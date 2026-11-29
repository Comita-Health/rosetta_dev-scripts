import type { IEta, IRun, IRunJob } from '../types.js';

export const groupsKey = (groups: string[]): string =>
  [...groups].sort().join(',');

export const median = (values: number[]): number | null => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] as number;
  }
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

export const elapsedSeconds = (startedAt: string, now: Date): number => {
  const start = Date.parse(startedAt);
  if (Number.isNaN(start) === true) {
    return 0;
  }
  return Math.max(0, Math.floor((now.getTime() - start) / 1000));
};

const successfulCompleted = (runs: IRun[]): IRun[] =>
  runs.filter(r => r.status === 'completed' && r.conclusion === 'success');

const withDuration = (runs: IRun[]): number[] =>
  successfulCompleted(runs)
    .map(r => r.durationSeconds)
    .filter((d): d is number => d !== undefined);

export const estimateRun = (
  run: IRun,
  history: IRun[],
  now: Date,
  minSamples: number,
  sampleSize: number
): IEta | null => {
  if (run.status !== 'in_progress') {
    return null;
  }
  const sameGroups = successfulCompleted(history).filter(
    r =>
      r.repo === run.repo &&
      r.kind === run.kind &&
      r.env === run.env &&
      groupsKey(r.groups) === groupsKey(run.groups)
  );
  const kindFallback = successfulCompleted(history).filter(
    r => r.repo === run.repo && r.kind === run.kind && r.env === run.env
  );
  const basis: IEta['basis'] =
    sameGroups.length >= minSamples ? 'groups' : 'kind';
  const pool = basis === 'groups' ? sameGroups : kindFallback;
  const sample = withDuration(pool).slice(-sampleSize);
  const expected = median(sample);
  if (expected === null) {
    return null;
  }
  const elapsed = elapsedSeconds(run.startedAt, now);
  return {
    expectedSeconds: expected,
    remainingSeconds: Math.max(0, expected - elapsed),
    sampleSize: sample.length,
    basis
  };
};

export const estimateJob = (
  run: IRun,
  job: IRunJob,
  history: IRun[],
  now: Date,
  minSamples: number,
  sampleSize: number
): IEta | null => {
  if (job.status !== 'in_progress' || job.startedAt === undefined) {
    return null;
  }
  const durationsFrom = (runs: IRun[]): number[] => {
    const vals: number[] = [];
    for (const r of runs) {
      for (const j of r.jobs) {
        if (
          j.id === job.id &&
          j.conclusion === 'success' &&
          j.durationSeconds !== undefined
        ) {
          vals.push(j.durationSeconds);
        }
      }
    }
    return vals;
  };
  const sameGroups = successfulCompleted(history).filter(
    r =>
      r.repo === run.repo &&
      r.kind === run.kind &&
      r.env === run.env &&
      groupsKey(r.groups) === groupsKey(run.groups)
  );
  const kindFallback = successfulCompleted(history).filter(
    r => r.repo === run.repo && r.kind === run.kind && r.env === run.env
  );
  const groupDurations = durationsFrom(sameGroups);
  const basis: IEta['basis'] =
    groupDurations.length >= minSamples ? 'groups' : 'kind';
  const sample = (
    basis === 'groups' ? groupDurations : durationsFrom(kindFallback)
  ).slice(-sampleSize);
  const expected = median(sample);
  if (expected === null) {
    return null;
  }
  const elapsed = elapsedSeconds(job.startedAt, now);
  return {
    expectedSeconds: expected,
    remainingSeconds: Math.max(0, expected - elapsed),
    sampleSize: sample.length,
    basis
  };
};
