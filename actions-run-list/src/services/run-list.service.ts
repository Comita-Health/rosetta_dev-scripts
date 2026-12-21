import { inject, injectable } from 'inversify';
import type { IRunRepository } from '../repositories/sqlite-run.repository.js';
import type { ICloudFormationRepository } from '../repositories/cloudformation.repository.js';
import type { ILiveUpdateRepository } from '../repositories/live-update.repository.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type {
  IClock,
  IRun,
  IRunJob,
  IRunJobView,
  IRunListConfig,
  IRunUpsert,
  IRunView,
  IStackProgressEvent
} from '../types.js';
import { elapsedSeconds, estimateJob, estimateRun } from '../utils/eta.js';
import { eventKey } from '../utils/parse-stack-events.js';
import { renderRunListHtml } from '../utils/render-html.js';

export interface IRunListService {
  record(input: IRunUpsert): Promise<IRun>;
  refreshExternal(): Promise<void>;
  upsert(input: IRunUpsert): Promise<IRunView>;
  list(): Promise<IRunView[]>;
  refreshDeployProgress(): Promise<void>;
}

/**
 * Run-list orchestration: merge attempts, skip remaining jobs on fail-fast,
 * attach CFN events to the active deploy job, and compute ETA from history.
 * Estimates live here — the file repository does not compute them.
 *
 * @remarks
 * A finished run or job stays finished. Parallel steps POST heartbeats
 * out of order, and a late `in_progress` must not cover the terminal
 * status that already landed. CloudFormation polling rewrites a row
 * only when a new event or step appears.
 *
 * A local CI run is closed when every job is already terminal, or when
 * it has been quiet between steps for `staleAfterMs`. A step that is
 * still `in_progress` is left alone so a long suite can keep running.
 */
@injectable()
export class RunListService implements IRunListService {
  constructor(
    @inject(ACTIONS_RUN_LIST_TOKENS.RunRepository)
    private readonly _runs: IRunRepository,
    @inject(ACTIONS_RUN_LIST_TOKENS.CloudFormationRepository)
    private readonly _cfn: ICloudFormationRepository,
    @inject(ACTIONS_RUN_LIST_TOKENS.Clock)
    private readonly _clock: IClock,
    @inject(ACTIONS_RUN_LIST_TOKENS.Config)
    private readonly _config: IRunListConfig,
    @inject(ACTIONS_RUN_LIST_TOKENS.LiveUpdateRepository)
    private readonly _live: ILiveUpdateRepository
  ) {}

  async record(input: IRunUpsert): Promise<IRun> {
    const now = this._clock.now();
    const nowIso = now.toISOString();
    return this._runs.update(input.runId, existing => {
      const merged = this._merge(existing, input, nowIso);
      const skipped = this._skipRemainingOnFailure(merged);
      return this._withDurations(skipped, now);
    });
  }

  async refreshExternal(): Promise<void> {
    if (this._runs.externalChange()) {
      await this._broadcast();
    }
  }

  async upsert(input: IRunUpsert): Promise<IRunView> {
    const saved = await this.record(input);
    const now = this._clock.now();
    const all = await this._runs.list();
    const view = this._toView(saved, all, now);
    await this._broadcast();
    return view;
  }

  async list(): Promise<IRunView[]> {
    const loaded = await this._runs.list();
    const now = this._clock.now();
    const all: IRun[] = [];
    for (const run of loaded) {
      const settled = this._settleAbandoned(run, now);
      if (settled !== run) {
        // A recorder may have advanced the run since the list was read.
        all.push(
          await this._runs.update(run.runId, current =>
            this._settleAbandoned(current ?? run, now)
          )
        );
      } else {
        all.push(run);
      }
    }
    const views = all.map(r => this._toView(r, all, now));
    views.sort((a, b) => {
      const aRun = a.status === 'in_progress' ? 0 : 1;
      const bRun = b.status === 'in_progress' ? 0 : 1;
      if (aRun !== bRun) {
        return aRun - bRun;
      }
      return Date.parse(b.startedAt) - Date.parse(a.startedAt);
    });
    return views;
  }

  /**
   * Close a laptop run whose emitter stopped.
   * Every job already terminal means the final POST never arrived.
   * No job running, and silence past `staleAfterMs`, means the process
   * died between steps. A job still `in_progress` is a live step.
   */
  private _settleAbandoned(run: IRun, now: Date): IRun {
    if (run.status !== 'in_progress' || run.source === 'cloudformation') {
      return run;
    }
    const running = run.jobs.some(job => job.status === 'in_progress');
    const open = run.jobs.some(
      job => job.status === 'queued' || job.status === 'in_progress'
    );
    const failed = run.jobs.some(job => job.conclusion === 'failure');
    const updated = Date.parse(run.updatedAt);
    const stale =
      Number.isNaN(updated) === false &&
      now.getTime() - updated > this._config.staleAfterMs;
    if (run.jobs.length > 0 && open === false) {
      return this._closeAbandoned(run, failed === true ? 'failure' : 'success');
    }
    if (running === false && stale === true) {
      return this._closeAbandoned(
        run,
        failed === true ? 'failure' : 'cancelled'
      );
    }
    return run;
  }

  private _closeAbandoned(
    run: IRun,
    conclusion: 'success' | 'failure' | 'cancelled'
  ): IRun {
    const end = run.updatedAt;
    const jobs = run.jobs.map(job => {
      if (job.status === 'queued') {
        return {
          ...job,
          status: 'skipped' as const,
          conclusion: 'skipped' as const
        };
      }
      if (job.status === 'in_progress') {
        return {
          ...job,
          status: 'completed' as const,
          conclusion:
            conclusion === 'failure'
              ? ('failure' as const)
              : ('cancelled' as const),
          finishedAt: job.finishedAt ?? end
        };
      }
      return job;
    });
    const endedAt = new Date(end);
    return {
      ...run,
      status: 'completed',
      conclusion,
      finishedAt: end,
      jobs,
      durationSeconds: Number.isNaN(endedAt.getTime())
        ? run.durationSeconds
        : elapsedSeconds(run.startedAt, endedAt)
    };
  }

  async refreshDeployProgress(): Promise<void> {
    const all = await this._runs.list();
    const now = this._clock.now();
    for (const run of all) {
      if (run.status !== 'in_progress') {
        continue;
      }
      if (run.kind === 'local-ci') {
        continue;
      }
      const stacks = this._activeStackNames(run);
      if (stacks.length === 0) {
        continue;
      }
      const incoming: IStackProgressEvent[] = [];
      for (const name of stacks) {
        const events = await this._cfn.describeStackEvents(name);
        incoming.push(...events);
      }
      await this._runs.update(run.runId, current => {
        const base = current ?? run;
        if (base.status !== 'in_progress' || base.kind === 'local-ci') {
          return base;
        }
        const merged = this._mergeNotes(base.progressNotes, incoming);
        const latest =
          merged.length === 0 ? undefined : merged[merged.length - 1];
        const nextStep =
          latest === undefined
            ? base.currentStep
            : `${latest.stackName} / ${latest.logicalId} ${latest.status}`;
        const notesChanged =
          merged.length !== base.progressNotes.length ||
          merged.some(
            (note, index) =>
              eventKey(note) !==
              eventKey(base.progressNotes[index] as IStackProgressEvent)
          );
        if (notesChanged === false && nextStep === base.currentStep) {
          return base;
        }
        const next: IRun = {
          ...base,
          progressNotes: merged,
          updatedAt: now.toISOString()
        };
        if (latest !== undefined) {
          next.currentStep = nextStep;
        }
        return next;
      });
    }
    await this._discoverExternalDeploys(all, now);
    await this._broadcast();
  }

  /**
   * Push a full HTML snapshot to laptop WebSocket clients. A send
   * failure must not fail the POST that recorded the run.
   */
  private async _broadcast(): Promise<void> {
    try {
      this._live.publish(renderRunListHtml(await this.list()));
    } catch {
      return;
    }
  }

  private async _discoverExternalDeploys(
    existing: IRun[],
    now: Date
  ): Promise<void> {
    const stacks = await this._cfn.listInProgressStacks();
    if (stacks.length === 0) {
      return;
    }
    const covered = new Set<string>();
    for (const run of existing) {
      if (run.status !== 'in_progress') {
        continue;
      }
      for (const name of this._activeStackNames(run)) {
        covered.add(name);
      }
      for (const job of run.jobs) {
        if (job.stackNames === undefined) {
          continue;
        }
        for (const n of job.stackNames) {
          covered.add(n);
        }
      }
    }
    const uncovered = stacks.filter(s => covered.has(s.stackName) === false);
    if (uncovered.length === 0) {
      return;
    }
    const env = this._envFromStackName(uncovered[0]?.stackName);
    const kind = env === 'prod' ? 'prod-deploy' : 'sandbox-deploy';
    const runId = `cfn-watch-${env}`;
    const notes: IStackProgressEvent[] = [];
    for (const s of uncovered) {
      notes.push(...(await this._cfn.describeStackEvents(s.stackName)));
    }
    const jobs: IRunJob[] = uncovered.map(s => ({
      id: s.stackName,
      name: s.stackName,
      status: 'in_progress' as const,
      conclusion: null,
      stackNames: [s.stackName],
      startedAt: now.toISOString()
    }));
    const latest = notes.length === 0 ? undefined : notes[notes.length - 1];
    const run: IRun = {
      runId,
      repo: 'cloudformation/watch',
      sha: 'unknown',
      kind,
      source: 'cloudformation',
      status: 'in_progress',
      conclusion: null,
      startedAt: now.toISOString(),
      jobs,
      progressNotes: this._mergeNotes([], notes),
      groups: [],
      env,
      actor: 'cloudformation',
      updatedAt: now.toISOString(),
      currentStep:
        latest === undefined
          ? uncovered[0]?.status
          : `${latest.stackName} / ${latest.logicalId} ${latest.status}`
    };
    await this._runs.upsert(run);
  }

  private _envFromStackName(stackName: string | undefined): 'dev' | 'prod' {
    if (stackName !== undefined && stackName.endsWith('-prod')) {
      return 'prod';
    }
    return 'dev';
  }

  private _activeStackNames(run: IRun): string[] {
    const names: string[] = [];
    for (const job of run.jobs) {
      if (job.status !== 'in_progress') {
        continue;
      }
      if (job.stackNames === undefined) {
        continue;
      }
      names.push(...job.stackNames);
    }
    return names;
  }

  private _merge(
    existing: IRun | undefined,
    input: IRunUpsert,
    nowIso: string
  ): IRun {
    const base: IRun =
      existing !== undefined
        ? existing
        : {
            runId: input.runId,
            repo: input.repo ?? 'unknown/unknown',
            sha: input.sha ?? '',
            kind: input.kind ?? 'local-ci',
            source: input.source ?? 'laptop',
            status: input.status ?? 'in_progress',
            conclusion: input.conclusion ?? null,
            startedAt: input.startedAt ?? nowIso,
            jobs: [],
            progressNotes: [],
            groups: [],
            env: input.env ?? null,
            actor: input.actor ?? 'unknown',
            updatedAt: nowIso
          };
    const jobs = this._mergeJobs(base.jobs, input.jobs);
    const notes = this._mergeNotes(
      base.progressNotes,
      input.progressNotes ?? []
    );
    const merged: IRun = {
      ...base,
      ...input,
      runId: input.runId,
      jobs,
      progressNotes: notes,
      updatedAt: nowIso,
      startedAt: input.startedAt ?? base.startedAt,
      groups: input.groups ?? base.groups,
      env: input.env === undefined ? base.env : input.env
    };
    if (
      existing !== undefined &&
      this._runRank(existing.status) > this._runRank(merged.status)
    ) {
      return {
        ...merged,
        status: existing.status,
        conclusion: existing.conclusion,
        finishedAt: existing.finishedAt,
        currentStep: existing.currentStep,
        failedStep: existing.failedStep,
        durationSeconds: existing.durationSeconds
      };
    }
    return merged;
  }

  /** Queued, then running, then a terminal status. Equal ranks may merge. */
  private _runRank(status: IRun['status']): number {
    if (status === 'queued') {
      return 0;
    }
    if (status === 'in_progress') {
      return 1;
    }
    return 2;
  }

  /** Same order as {@link _runRank}. `skipped` is terminal. */
  private _jobRank(status: IRunJob['status']): number {
    if (status === 'queued') {
      return 0;
    }
    if (status === 'in_progress') {
      return 1;
    }
    return 2;
  }

  private _mergeJobs(
    existing: IRunJob[],
    incoming: IRunJob[] | undefined
  ): IRunJob[] {
    if (incoming === undefined) {
      return existing;
    }
    const byId = new Map<string, IRunJob>();
    for (const job of existing) {
      byId.set(job.id, job);
    }
    const order: string[] = [];
    for (const job of incoming) {
      if (order.includes(job.id) === false) {
        order.push(job.id);
      }
      const prev = byId.get(job.id);
      byId.set(job.id, prev === undefined ? job : this._mergeJob(prev, job));
    }
    for (const job of existing) {
      if (order.includes(job.id) === false) {
        order.push(job.id);
      }
    }
    return order.map(id => byId.get(id) as IRunJob);
  }

  /**
   * Keep a terminal job when a late heartbeat still says queued or
   * running. Stack names from the heartbeat still fill in.
   */
  private _mergeJob(prev: IRunJob, incoming: IRunJob): IRunJob {
    if (this._jobRank(prev.status) > this._jobRank(incoming.status)) {
      return {
        ...prev,
        name: incoming.name,
        stackNames: incoming.stackNames ?? prev.stackNames
      };
    }
    return { ...prev, ...incoming };
  }

  private _mergeNotes(
    existing: IStackProgressEvent[],
    incoming: IStackProgressEvent[]
  ): IStackProgressEvent[] {
    const seen = new Set(existing.map(eventKey));
    const out = [...existing];
    for (const ev of incoming) {
      const key = eventKey(ev);
      if (seen.has(key) === true) {
        continue;
      }
      seen.add(key);
      out.push(ev);
    }
    const cap = this._config.progressNotesCap;
    if (out.length <= cap) {
      return out;
    }
    return out.slice(out.length - cap);
  }

  private _skipRemainingOnFailure(run: IRun): IRun {
    const failed =
      run.conclusion === 'failure' ||
      run.jobs.some(j => j.conclusion === 'failure');
    if (failed === false) {
      return run;
    }
    const jobs = run.jobs.map(j => {
      if (j.status !== 'queued') {
        return j;
      }
      return {
        ...j,
        status: 'skipped' as const,
        conclusion: 'skipped' as const
      };
    });
    const failedJob = run.jobs.find(j => j.conclusion === 'failure');
    return {
      ...run,
      jobs,
      failedStep:
        run.failedStep ?? (failedJob === undefined ? undefined : failedJob.name)
    };
  }

  private _withDurations(run: IRun, now: Date): IRun {
    const jobs = run.jobs.map(j => {
      if (j.startedAt === undefined) {
        return j;
      }
      if (j.finishedAt !== undefined && j.durationSeconds === undefined) {
        return {
          ...j,
          durationSeconds: elapsedSeconds(j.startedAt, new Date(j.finishedAt))
        };
      }
      return j;
    });
    let durationSeconds = run.durationSeconds;
    if (run.status === 'completed' && durationSeconds === undefined) {
      const end = run.finishedAt === undefined ? now : new Date(run.finishedAt);
      durationSeconds = elapsedSeconds(run.startedAt, end);
    } else if (run.status === 'in_progress') {
      durationSeconds = elapsedSeconds(run.startedAt, now);
    }
    return { ...run, jobs, durationSeconds };
  }

  private _toView(run: IRun, history: IRun[], now: Date): IRunView {
    const updated = Date.parse(run.updatedAt);
    const stale =
      run.status === 'in_progress' &&
      Number.isNaN(updated) === false &&
      now.getTime() - updated > this._config.staleAfterMs;
    const eta = estimateRun(
      run,
      history.filter(r => r.runId !== run.runId),
      now,
      this._config.etaMinSamples,
      this._config.etaSampleSize
    );
    const jobs: IRunJobView[] = run.jobs.map(j => ({
      ...j,
      eta: estimateJob(
        run,
        j,
        history.filter(r => r.runId !== run.runId),
        now,
        this._config.etaMinSamples,
        this._config.etaSampleSize
      )
    }));
    return { ...run, eta, stale, jobs };
  }
}
