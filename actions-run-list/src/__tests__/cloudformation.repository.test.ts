import 'reflect-metadata';
import { Container } from 'inversify';
import { CloudFormationRepository } from '../repositories/cloudformation.repository.js';
import type { IProcessRepository } from '../repositories/node-process.repository.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import { testConfig } from './fixtures.js';

describe('CloudFormationRepository', () => {
  let processRepo: jest.Mocked<IProcessRepository>;
  let repo: CloudFormationRepository;

  beforeEach(() => {
    processRepo = { execFile: jest.fn() };
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.ProcessRepository)
      .toConstantValue(processRepo);
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig('/tmp/x.jsonl'));
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.CloudFormationRepository)
      .to(CloudFormationRepository);
    repo = container.get(ACTIONS_RUN_LIST_TOKENS.CloudFormationRepository);
  });

  it('returns no events when AWS CLI fails (expired SSO)', async () => {
    processRepo.execFile.mockResolvedValue({
      stdout: '',
      stderr: 'ExpiredToken',
      code: 255
    });
    await expect(
      repo.describeStackEvents('FrontendTherapy-comita-dev')
    ).resolves.toEqual([]);
  });

  it('maps CLI JSON to progress events', async () => {
    processRepo.execFile.mockResolvedValue({
      stdout: JSON.stringify({
        StackEvents: [
          {
            Timestamp: '2026-11-29T12:00:00Z',
            StackName: 'FrontendTherapy-comita-dev',
            LogicalResourceId: 'FrontendSpa',
            ResourceStatus: 'UPDATE_IN_PROGRESS'
          }
        ]
      }),
      stderr: '',
      code: 0
    });
    const events = await repo.describeStackEvents('FrontendTherapy-comita-dev');
    expect(events[0]?.logicalId).toBe('FrontendSpa');
  });

  it('returns no stacks when list-stacks fails', async () => {
    processRepo.execFile.mockResolvedValue({
      stdout: '',
      stderr: 'ExpiredToken',
      code: 1
    });
    await expect(repo.listInProgressStacks()).resolves.toEqual([]);
  });

  it('lists in-progress stacks from CLI JSON', async () => {
    processRepo.execFile.mockResolvedValue({
      stdout: JSON.stringify({
        StackSummaries: [
          {
            StackName: 'Frontend-comita-dev',
            StackStatus: 'UPDATE_IN_PROGRESS'
          }
        ]
      }),
      stderr: '',
      code: 0
    });
    await expect(repo.listInProgressStacks()).resolves.toEqual([
      { stackName: 'Frontend-comita-dev', status: 'UPDATE_IN_PROGRESS' }
    ]);
  });
});
