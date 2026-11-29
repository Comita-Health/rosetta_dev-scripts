import { inject, injectable } from 'inversify';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type {
  IInProgressStack,
  IRunListConfig,
  IStackProgressEvent
} from '../types.js';
import type { IProcessRepository } from './node-process.repository.js';
import {
  parseInProgressStacks,
  parseStackEvents
} from '../utils/parse-stack-events.js';

export interface ICloudFormationRepository {
  describeStackEvents(stackName: string): Promise<IStackProgressEvent[]>;
  listInProgressStacks(): Promise<IInProgressStack[]>;
}

/**
 * CloudFormation progress via AWS CLI. Expired SSO returns empty lists so
 * laptop CI rows keep working. Never exposes SDK types or physical ids.
 */
@injectable()
export class CloudFormationRepository implements ICloudFormationRepository {
  constructor(
    @inject(ACTIONS_RUN_LIST_TOKENS.ProcessRepository)
    private readonly _process: IProcessRepository,
    @inject(ACTIONS_RUN_LIST_TOKENS.Config)
    private readonly _config: IRunListConfig
  ) {}

  async describeStackEvents(stackName: string): Promise<IStackProgressEvent[]> {
    const result = await this._process.execFile('aws', [
      'cloudformation',
      'describe-stack-events',
      '--stack-name',
      stackName,
      '--max-items',
      '80',
      '--output',
      'json'
    ]);
    if (result.code !== 0) {
      return [];
    }
    return parseStackEvents(result.stdout, this._config.statusReasonMaxChars);
  }

  async listInProgressStacks(): Promise<IInProgressStack[]> {
    const result = await this._process.execFile('aws', [
      'cloudformation',
      'list-stacks',
      '--stack-status-filter',
      'CREATE_IN_PROGRESS',
      'UPDATE_IN_PROGRESS',
      'UPDATE_COMPLETE_CLEANUP_IN_PROGRESS',
      'DELETE_IN_PROGRESS',
      '--output',
      'json'
    ]);
    if (result.code !== 0) {
      return [];
    }
    return parseInProgressStacks(result.stdout);
  }
}
