import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Container, injectable } from 'inversify';
import { RunHandler, type IRunHandler } from './handlers/run.handler.js';
import {
  CloudFormationRepository,
  type ICloudFormationRepository
} from './repositories/cloudformation.repository.js';
import {
  SqliteRunRepository,
  type IRunRepository
} from './repositories/sqlite-run.repository.js';
import {
  LiveUpdateRepository,
  type ILiveUpdateRepository
} from './repositories/live-update.repository.js';
import {
  NodeProcessRepository,
  type IProcessRepository
} from './repositories/node-process.repository.js';
import {
  RunListService,
  type IRunListService
} from './services/run-list.service.js';
import { ACTIONS_RUN_LIST_TOKENS } from './tokens.js';
import type { IClock, IRunListConfig } from './types.js';

@injectable()
class SystemClock implements IClock {
  now(): Date {
    return new Date();
  }
}

const defaultDir = (): string => join(homedir(), '.rosetta', 'actions-runs');

const readOrCreateToken = (dir: string): string => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'token');
  if (existsSync(path) === true) {
    const existing = readFileSync(path, 'utf8').trim();
    if (existing.length > 0) {
      return existing;
    }
  }
  const token = randomBytes(32).toString('hex');
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  return token;
};

export const loadConfig = (
  env: NodeJS.ProcessEnv = process.env
): IRunListConfig => {
  const dir = env.ACTIONS_RUNS_DIR ?? defaultDir();
  const portRaw = env.ACTIONS_RUN_LIST_PORT ?? '8788';
  const port = Number(portRaw);
  return {
    bindHost: env.ACTIONS_RUN_LIST_BIND ?? '127.0.0.1',
    port: Number.isFinite(port) === true ? port : 8788,
    token: env.ACTIONS_RUN_LIST_TOKEN ?? readOrCreateToken(dir),
    storePath: join(dir, 'runs.sqlite'),
    staleAfterMs: 15 * 60 * 1000,
    etaMinSamples: 3,
    etaSampleSize: 20,
    progressNotesCap: 80,
    statusReasonMaxChars: 200
  };
};

export type RunListApp = {
  close(): void;
  handler: IRunHandler;
  service: IRunListService;
  liveUpdates: ILiveUpdateRepository;
  config: IRunListConfig;
};

export const createApp = (
  config: IRunListConfig,
  clock: IClock = new SystemClock()
): RunListApp => {
  const container = new Container();
  container
    .bind<IRunListConfig>(ACTIONS_RUN_LIST_TOKENS.Config)
    .toConstantValue(config);
  container.bind<IClock>(ACTIONS_RUN_LIST_TOKENS.Clock).toConstantValue(clock);
  container
    .bind<IProcessRepository>(ACTIONS_RUN_LIST_TOKENS.ProcessRepository)
    .to(NodeProcessRepository);
  container
    .bind<ICloudFormationRepository>(
      ACTIONS_RUN_LIST_TOKENS.CloudFormationRepository
    )
    .to(CloudFormationRepository);
  container
    .bind<IRunRepository>(ACTIONS_RUN_LIST_TOKENS.RunRepository)
    .to(SqliteRunRepository)
    .inSingletonScope();
  container
    .bind<ILiveUpdateRepository>(ACTIONS_RUN_LIST_TOKENS.LiveUpdateRepository)
    .to(LiveUpdateRepository)
    .inSingletonScope();
  container
    .bind<IRunListService>(ACTIONS_RUN_LIST_TOKENS.RunListService)
    .to(RunListService);
  container
    .bind<IRunHandler>(ACTIONS_RUN_LIST_TOKENS.RunHandler)
    .to(RunHandler);
  return {
    close: () =>
      container
        .get<IRunRepository>(ACTIONS_RUN_LIST_TOKENS.RunRepository)
        .close(),
    handler: container.get<IRunHandler>(ACTIONS_RUN_LIST_TOKENS.RunHandler),
    service: container.get<IRunListService>(
      ACTIONS_RUN_LIST_TOKENS.RunListService
    ),
    liveUpdates: container.get<ILiveUpdateRepository>(
      ACTIONS_RUN_LIST_TOKENS.LiveUpdateRepository
    ),
    config
  };
};
