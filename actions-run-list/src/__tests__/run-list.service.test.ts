import 'reflect-metadata';
import { Container } from 'inversify';
import { RunListService } from '../services/run-list.service.js';
import type { IRunRepository } from '../repositories/file-run.repository.js';
import type { ICloudFormationRepository } from '../repositories/cloudformation.repository.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type { IClock, IRun } from '../types.js';
import { job, run, testConfig } from './fixtures.js';

describe('RunListService', () => {
  let store: Map<string, IRun>;
  let repo: jest.Mocked<IRunRepository>;
  let cfn: jest.Mocked<ICloudFormationRepository>;
  let now: Date;
  let service: RunListService;

  beforeEach(() => {
    store = new Map();
    now = new Date('2026-11-29T12:06:00.000Z');
    repo = {
      list: jest.fn(async () => [...store.values()]),
      get: jest.fn(async id => store.get(id)),
      upsert: jest.fn(async r => {
        store.set(r.runId, r);
        return r;
      })
    };
    cfn = {
      describeStackEvents: jest.fn().mockResolvedValue([]),
      listInProgressStacks: jest.fn().mockResolvedValue([])
    };
    const clock: IClock = { now: () => now };
    const container = new Container();
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).toConstantValue(repo);
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.CloudFormationRepository)
      .toConstantValue(cfn);
    container.bind(ACTIONS_RUN_LIST_TOKENS.Clock).toConstantValue(clock);
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig('/tmp/unused.jsonl'));
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunListService).to(RunListService);
    service = container.get(ACTIONS_RUN_LIST_TOKENS.RunListService);
  });

  it('skips remaining queued jobs when a job fails', async () => {
    const view = await service.upsert({
      runId: 'r1',
      kind: 'local-ci',
      status: 'completed',
      conclusion: 'failure',
      startedAt: '2026-11-29T12:00:00.000Z',
      jobs: [
        job({
          id: 'install',
          name: 'yarn install',
          status: 'completed',
          conclusion: 'success'
        }),
        job({
          id: 'lint',
          name: 'backend lint',
          status: 'completed',
          conclusion: 'failure',
          finishedAt: '2026-11-29T12:01:00.000Z'
        }),
        job({
          id: 'test',
          name: 'backend unit + coverage gate',
          status: 'queued'
        })
      ]
    });
    expect(view.jobs[2]?.status).toBe('skipped');
    expect(view.jobs[2]?.conclusion).toBe('skipped');
    expect(view.failedStep).toBe('backend lint');
  });

  it('lists in-progress runs before completed ones', async () => {
    await service.upsert({
      runId: 'done',
      status: 'completed',
      conclusion: 'success',
      startedAt: '2026-11-29T11:00:00.000Z'
    });
    await service.upsert({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z'
    });
    const listed = await service.list();
    expect(listed.map(r => r.runId)).toEqual(['live', 'done']);
  });

  it('marks a run stale after 15 minutes without an update', async () => {
    await service.upsert({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T11:00:00.000Z'
    });
    now = new Date('2026-11-29T12:22:00.000Z');
    const listed = await service.list();
    expect(listed[0]?.stale).toBe(true);
  });

  it('does not compute ETA with zero history', async () => {
    const view = await service.upsert({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z'
    });
    expect(view.eta).toBeNull();
  });

  it('appends CloudFormation events onto the active job without duplicates', async () => {
    await service.upsert({
      runId: 'dep',
      kind: 'sandbox-deploy',
      env: 'dev',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z',
      jobs: [
        job({
          id: 'frontend:therapy',
          name: 'frontend:therapy',
          status: 'in_progress',
          stackNames: ['FrontendTherapy-comita-dev'],
          startedAt: '2026-11-29T12:04:00.000Z'
        })
      ]
    });
    const event = {
      at: '2026-11-29T12:05:00.000Z',
      stackName: 'FrontendTherapy-comita-dev',
      logicalId: 'FrontendSpa',
      status: 'UPDATE_IN_PROGRESS'
    };
    cfn.describeStackEvents.mockResolvedValue([event]);
    await service.refreshDeployProgress();
    await service.refreshDeployProgress();
    const listed = await service.list();
    expect(listed[0]?.progressNotes).toHaveLength(1);
    expect(listed[0]?.currentStep).toContain('FrontendSpa');
    expect(cfn.describeStackEvents).toHaveBeenCalledWith(
      'FrontendTherapy-comita-dev'
    );
  });

  it('caps progress notes at 80', async () => {
    const notes = Array.from({ length: 85 }, (_, i) => ({
      at: `2026-11-29T12:00:${String(i).padStart(2, '0')}.000Z`,
      stackName: 'FrontendTherapy-comita-dev',
      logicalId: 'FrontendSpa',
      status: `UPDATE_IN_PROGRESS_${i}`
    }));
    await service.upsert({
      runId: 'dep',
      kind: 'sandbox-deploy',
      env: 'dev',
      status: 'in_progress',
      progressNotes: notes
    });
    const listed = await service.list();
    expect(listed[0]?.progressNotes).toHaveLength(80);
    expect(listed[0]?.progressNotes[0]?.status).toBe('UPDATE_IN_PROGRESS_5');
  });

  it('sorts in-progress runs by startedAt when ranks tie', async () => {
    await service.upsert({
      runId: 'older',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T11:00:00.000Z'
    });
    await service.upsert({
      runId: 'newer',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z'
    });
    const listed = await service.list();
    expect(listed.map(r => r.runId)).toEqual(['newer', 'older']);
  });

  it('merges new job fields onto an existing run and keeps leftover jobs', async () => {
    await service.upsert({
      runId: 'r1',
      jobs: [
        job({ id: 'install', name: 'yarn install', status: 'completed', conclusion: 'success' }),
        job({ id: 'lint', name: 'backend lint', status: 'queued' })
      ]
    });
    const view = await service.upsert({
      runId: 'r1',
      jobs: [
        job({
          id: 'install',
          status: 'completed',
          conclusion: 'success',
          startedAt: '2026-11-29T12:00:00.000Z',
          finishedAt: '2026-11-29T12:01:10.000Z'
        })
      ]
    });
    expect(view.jobs).toHaveLength(2);
    expect(view.jobs[0]?.durationSeconds).toBe(70);
    expect(view.jobs[1]?.id).toBe('lint');
  });

  it('skips CFN describe when a deploy has no in-progress stacks', async () => {
    await service.upsert({
      runId: 'dep',
      kind: 'sandbox-deploy',
      env: 'dev',
      status: 'in_progress',
      jobs: [job({ id: 'zones', status: 'queued' })]
    });
    await service.refreshDeployProgress();
    expect(cfn.describeStackEvents).not.toHaveBeenCalled();
  });

  it('skips CloudFormation polling for local-ci rows', async () => {
    await service.upsert({
      runId: 'ci',
      kind: 'local-ci',
      status: 'in_progress',
      conclusion: null
    });
    await service.refreshDeployProgress();
    expect(cfn.describeStackEvents).not.toHaveBeenCalled();
  });

  it('does not invent a second row when stacks are already covered', async () => {
    await service.upsert({
      runId: 'dep',
      kind: 'sandbox-deploy',
      env: 'dev',
      status: 'in_progress',
      jobs: [
        job({
          id: 'frontend:admissions',
          status: 'in_progress',
          stackNames: ['Frontend-comita-dev']
        })
      ]
    });
    cfn.listInProgressStacks.mockResolvedValue([
      { stackName: 'Frontend-comita-dev', status: 'UPDATE_IN_PROGRESS' }
    ]);
    await service.refreshDeployProgress();
    const listed = await service.list();
    expect(listed.filter(r => r.source === 'cloudformation')).toHaveLength(0);
  });

  it('labels prod stacks as prod-deploy', async () => {
    cfn.listInProgressStacks.mockResolvedValue([
      { stackName: 'Frontend-comita-prod', status: 'UPDATE_IN_PROGRESS' }
    ]);
    await service.refreshDeployProgress();
    const listed = await service.list();
    expect(listed[0]?.kind).toBe('prod-deploy');
    expect(listed[0]?.env).toBe('prod');
  });

  it('creates a cloudformation-sourced row for uncovered in-progress stacks', async () => {
    cfn.listInProgressStacks.mockResolvedValue([
      { stackName: 'Frontend-comita-dev', status: 'UPDATE_IN_PROGRESS' }
    ]);
    cfn.describeStackEvents.mockResolvedValue([
      {
        at: '2026-11-29T12:05:00.000Z',
        stackName: 'Frontend-comita-dev',
        logicalId: 'Spa',
        status: 'UPDATE_IN_PROGRESS'
      }
    ]);
    await service.refreshDeployProgress();
    const listed = await service.list();
    expect(listed[0]?.source).toBe('cloudformation');
    expect(listed[0]?.kind).toBe('sandbox-deploy');
    expect(listed[0]?.env).toBe('dev');
    expect(listed[0]?.runId).toBe('cfn-watch-dev');
  });
});
