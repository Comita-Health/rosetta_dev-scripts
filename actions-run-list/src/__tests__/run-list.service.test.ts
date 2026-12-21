import 'reflect-metadata';
import { Container } from 'inversify';
import { RunListService } from '../services/run-list.service.js';
import type { IRunRepository } from '../repositories/sqlite-run.repository.js';
import type { ICloudFormationRepository } from '../repositories/cloudformation.repository.js';
import type { ILiveUpdateRepository } from '../repositories/live-update.repository.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type { IClock, IRun } from '../types.js';
import { job, run, testConfig } from './fixtures.js';

describe('RunListService', () => {
  let store: Map<string, IRun>;
  let repo: jest.Mocked<IRunRepository>;
  let cfn: jest.Mocked<ICloudFormationRepository>;
  let live: jest.Mocked<ILiveUpdateRepository>;
  let now: Date;
  let service: RunListService;

  beforeEach(() => {
    store = new Map();
    now = new Date('2026-11-29T12:06:00.000Z');
    repo = {
      externalChange: jest.fn(),
      close: jest.fn(),
      list: jest.fn(async () => [...store.values()]),
      get: jest.fn(async id => store.get(id)),
      upsert: jest.fn(async r => {
        store.set(r.runId, r);
        return r;
      }),
      update: jest.fn(async (runId, mutate) => {
        const next = await mutate(store.get(runId));
        store.set(next.runId, next);
        return next;
      })
    };
    cfn = {
      describeStackEvents: jest.fn().mockResolvedValue([]),
      listInProgressStacks: jest.fn().mockResolvedValue([])
    };
    live = {
      addClient: jest.fn(),
      removeClient: jest.fn(),
      publish: jest.fn()
    };
    const clock: IClock = { now: () => now };
    const container = new Container();
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).toConstantValue(repo);
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.CloudFormationRepository)
      .toConstantValue(cfn);
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.LiveUpdateRepository)
      .toConstantValue(live);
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

  it('closes a local CI run whose jobs already finished', async () => {
    await service.upsert({
      runId: 'ci',
      kind: 'local-ci',
      status: 'in_progress',
      conclusion: null,
      currentStep: 'CDK snapshot tests (synth comparison)',
      startedAt: '2026-11-29T12:00:00.000Z',
      jobs: [
        job({
          id: 'cdk-snapshots',
          status: 'completed',
          conclusion: 'success'
        })
      ]
    });
    const listed = await service.list();
    expect(listed[0]?.status).toBe('completed');
    expect(listed[0]?.conclusion).toBe('success');
    expect(listed[0]?.stale).toBe(false);
  });

  it('cancels a local CI run that went quiet between steps', async () => {
    await service.upsert({
      runId: 'ci',
      kind: 'local-ci',
      status: 'in_progress',
      conclusion: null,
      currentStep: 'therapy tests',
      startedAt: '2026-11-29T11:00:00.000Z',
      jobs: [
        job({
          id: 'therapy-tests',
          status: 'completed',
          conclusion: 'success'
        }),
        job({ id: 'cdk-snapshots', status: 'queued' })
      ]
    });
    now = new Date('2026-11-29T12:22:00.000Z');
    const listed = await service.list();
    expect(listed[0]?.status).toBe('completed');
    expect(listed[0]?.conclusion).toBe('cancelled');
    expect(listed[0]?.stale).toBe(false);
    expect(listed[0]?.jobs[1]?.status).toBe('skipped');
    expect(listed[0]?.currentStep).toBe('therapy tests');
  });

  it('leaves a long in-progress step running after 15 minutes', async () => {
    await service.upsert({
      runId: 'ci',
      kind: 'local-ci',
      status: 'in_progress',
      conclusion: null,
      currentStep: 'therapy tests',
      startedAt: '2026-11-29T11:00:00.000Z',
      jobs: [
        job({
          id: 'therapy-tests',
          status: 'in_progress',
          startedAt: '2026-11-29T12:00:00.000Z'
        })
      ]
    });
    now = new Date('2026-11-29T12:22:00.000Z');
    const listed = await service.list();
    expect(listed[0]?.status).toBe('in_progress');
    expect(listed[0]?.stale).toBe(true);
    expect(listed[0]?.jobs[0]?.status).toBe('in_progress');
  });

  it('cancels a quiet run that never started a job', async () => {
    await service.upsert({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T11:00:00.000Z'
    });
    now = new Date('2026-11-29T12:22:00.000Z');
    const listed = await service.list();
    expect(listed[0]?.status).toBe('completed');
    expect(listed[0]?.conclusion).toBe('cancelled');
    expect(listed[0]?.stale).toBe(false);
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
        job({
          id: 'install',
          name: 'yarn install',
          status: 'completed',
          conclusion: 'success'
        }),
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

  it('keeps a completed run when a late heartbeat says it is running', async () => {
    await service.upsert({
      runId: 'r1',
      status: 'completed',
      conclusion: 'success',
      currentStep: 'health',
      finishedAt: '2026-11-29T12:10:00.000Z',
      jobs: [
        job({
          id: 'promote-admin',
          status: 'completed',
          conclusion: 'success',
          finishedAt: '2026-11-29T12:09:00.000Z'
        })
      ]
    });
    const view = await service.upsert({
      runId: 'r1',
      status: 'in_progress',
      conclusion: null,
      currentStep: 'promote-admin',
      jobs: [
        job({
          id: 'promote-admin',
          status: 'in_progress',
          conclusion: null
        })
      ]
    });
    expect(view.status).toBe('completed');
    expect(view.conclusion).toBe('success');
    expect(view.currentStep).toBe('health');
    expect(view.finishedAt).toBe('2026-11-29T12:10:00.000Z');
    expect(view.jobs[0]?.status).toBe('completed');
    expect(view.jobs[0]?.conclusion).toBe('success');
  });

  it('does not refresh updatedAt when CloudFormation events are unchanged', async () => {
    await service.upsert({
      runId: 'dep',
      kind: 'sandbox-deploy',
      env: 'dev',
      status: 'in_progress',
      conclusion: null,
      currentStep: 'promote-admin',
      jobs: [
        job({
          id: 'promote-admin',
          status: 'in_progress',
          stackNames: ['PromoteAdmin-comita-dev']
        })
      ]
    });
    const event = {
      at: '2026-11-29T12:05:00.000Z',
      stackName: 'PromoteAdmin-comita-dev',
      logicalId: 'Admin',
      status: 'UPDATE_COMPLETE'
    };
    cfn.describeStackEvents.mockResolvedValue([event]);
    await service.refreshDeployProgress();
    const first = (await service.list())[0]?.updatedAt;
    now = new Date('2026-11-29T12:40:00.000Z');
    await service.refreshDeployProgress();
    const second = (await service.list())[0];
    expect(second?.updatedAt).toBe(first);
    expect(second?.currentStep).toContain('Admin');
    expect(second?.stale).toBe(true);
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

  it('publishes HTML to live clients after upsert', async () => {
    await service.upsert({
      runId: 'live-1',
      kind: 'local-ci',
      status: 'in_progress',
      conclusion: null,
      sha: 'abc1234',
      startedAt: '2026-11-29T12:00:00.000Z',
      jobs: [job({ id: 'health', name: 'health', status: 'in_progress' })]
    });
    expect(live.publish).toHaveBeenCalledTimes(1);
    const html = live.publish.mock.calls[0]?.[0] as string;
    expect(html).toContain('abc1234');
    expect(html).toContain("new WebSocket(proto+'://'+location.host+'/ws')");
    expect(html).not.toContain('http-equiv="refresh"');
  });

  it('does not fail upsert when live publish throws', async () => {
    live.publish.mockImplementation(() => {
      throw new Error('socket closed');
    });
    const view = await service.upsert({
      runId: 'live-2',
      status: 'completed',
      conclusion: 'success',
      startedAt: '2026-11-29T12:00:00.000Z'
    });
    expect(view.runId).toBe('live-2');
  });

  it('publishes HTML after a CloudFormation refresh tick', async () => {
    store.set(
      'dep-1',
      run({
        runId: 'dep-1',
        kind: 'sandbox-deploy',
        status: 'in_progress',
        conclusion: null,
        jobs: [
          job({
            id: 'cdk',
            name: 'cdk deploy',
            status: 'in_progress',
            stackNames: ['Frontend-comita-dev']
          })
        ]
      })
    );
    cfn.describeStackEvents.mockResolvedValue([
      {
        at: '2026-11-29T12:05:00.000Z',
        stackName: 'Frontend-comita-dev',
        logicalId: 'Spa',
        status: 'UPDATE_IN_PROGRESS'
      }
    ]);
    await service.refreshDeployProgress();
    expect(live.publish).toHaveBeenCalled();
    const html = live.publish.mock.calls.at(-1)?.[0] as string;
    expect(html).toContain('cdk deploy');
  });

  it('records offline without scanning history and publishes external changes once', async () => {
    await service.record({ runId: 'offline' });
    expect(repo.list).not.toHaveBeenCalled();
    expect(live.publish).not.toHaveBeenCalled();
    repo.externalChange.mockReturnValueOnce(true).mockReturnValue(false);
    await service.refreshExternal();
    await service.refreshExternal();
    expect(live.publish).toHaveBeenCalledTimes(1);
  });

  it('rechecks a stale run after acquiring the writer lock', async () => {
    const stale = run({
      runId: 'r1',
      status: 'in_progress',
      conclusion: null,
      updatedAt: '2026-11-29T10:00:00.000Z'
    });
    repo.list.mockResolvedValueOnce([stale]);
    const active = {
      ...stale,
      jobs: [job({ id: 'latest', status: 'in_progress' })],
      updatedAt: now.toISOString()
    };
    store.set('r1', active);
    const result = await service.list();
    expect(result[0]?.status).toBe('in_progress');
    expect(store.get('r1')).toEqual(active);
  });
});
