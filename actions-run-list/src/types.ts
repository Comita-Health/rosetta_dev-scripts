export type RunKind = 'local-ci' | 'sandbox-deploy' | 'prod-deploy';
export type RunSource = 'laptop' | 'cloudformation';
export type RunStatus = 'queued' | 'in_progress' | 'completed';
export type JobStatus = 'queued' | 'in_progress' | 'completed' | 'skipped';
export type RunConclusion =
  'success' | 'failure' | 'cancelled' | 'skipped' | null;
export type DeployEnv = 'dev' | 'prod' | null;

export interface IEta {
  expectedSeconds: number;
  remainingSeconds: number;
  sampleSize: number;
  basis: 'groups' | 'kind';
}

export interface IRunJob {
  id: string;
  name: string;
  status: JobStatus;
  conclusion: RunConclusion;
  startedAt?: string;
  finishedAt?: string;
  durationSeconds?: number;
  stackNames?: string[];
}

export interface IStackProgressEvent {
  at: string;
  stackName: string;
  logicalId: string;
  status: string;
  statusReason?: string;
}

export interface IRun {
  runId: string;
  repo: string;
  sha: string;
  kind: RunKind;
  source: RunSource;
  status: RunStatus;
  conclusion: RunConclusion;
  startedAt: string;
  finishedAt?: string;
  durationSeconds?: number;
  jobs: IRunJob[];
  currentStep?: string;
  progressNotes: IStackProgressEvent[];
  groups: string[];
  failedStep?: string;
  hosts?: string[];
  env: DeployEnv;
  actor: string;
  logPath?: string;
  githubStatusContext?: 'local-ci' | 'sandbox-deploy';
  updatedAt: string;
}

export type IRunUpsert = Partial<IRun> & Pick<IRun, 'runId'>;

export type IRunJobView = IRunJob & { eta: IEta | null };

export type IRunView = Omit<IRun, 'jobs'> & {
  eta: IEta | null;
  stale: boolean;
  jobs: IRunJobView[];
};

export interface IRunListConfig {
  bindHost: string;
  port: number;
  token: string;
  storePath: string;
  staleAfterMs: number;
  etaMinSamples: number;
  etaSampleSize: number;
  progressNotesCap: number;
  statusReasonMaxChars: number;
}

export interface IClock {
  now(): Date;
}

export type IProcessResult = {
  stdout: string;
  stderr: string;
  code: number;
};

export type IInProgressStack = {
  stackName: string;
  status: string;
};

/** API Gateway / Lambda Function URL payload format 2.0 (subset). */
export type FunctionUrlEvent = {
  version: string;
  rawPath: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext: {
    http: {
      method: string;
      path: string;
    };
  };
};

export type FunctionUrlResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

export type HttpDispatchInput = {
  method: string;
  pathname: string;
  rawBody: Buffer;
  authorizationHeader: string | undefined;
  runTokenHeader: string | undefined;
};

export type HttpDispatchOutput = {
  status: number;
  contentType: string;
  body: string;
};
