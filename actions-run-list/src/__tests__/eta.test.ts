import {
  elapsedSeconds,
  estimateJob,
  estimateRun,
  median
} from '../utils/eta.js';
import { job, run } from './fixtures.js';

describe('elapsedSeconds', () => {
  it('returns 0 for an invalid start', () => {
    expect(elapsedSeconds('not-a-date', new Date())).toBe(0);
  });
});

describe('median', () => {
  it('returns null for an empty list', () => {
    expect(median([])).toBeNull();
  });

  it('returns the middle value for an odd-sized sample', () => {
    expect(median([600, 600, 600])).toBe(600);
  });

  it('averages the two middle values for an even-sized sample', () => {
    expect(median([100, 200, 300, 400])).toBe(250);
  });
});

describe('estimateRun', () => {
  const now = new Date('2026-11-29T12:06:00.000Z');
  const history = [
    run({ runId: 'h1', durationSeconds: 600 }),
    run({ runId: 'h2', durationSeconds: 600 }),
    run({ runId: 'h3', durationSeconds: 600 })
  ];

  it('uses the median of three 10-minute CI runs', () => {
    const current = run({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z',
      finishedAt: undefined,
      durationSeconds: undefined
    });
    const eta = estimateRun(current, history, now, 3, 20);
    expect(eta).toEqual({
      expectedSeconds: 600,
      remainingSeconds: 240,
      sampleSize: 3,
      basis: 'groups'
    });
  });

  it('reports longer than usual as remaining 0 after 12 minutes', () => {
    const late = new Date('2026-11-29T12:12:00.000Z');
    const current = run({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z',
      finishedAt: undefined
    });
    const eta = estimateRun(current, history, late, 3, 20);
    expect(eta?.remainingSeconds).toBe(0);
    expect(eta?.expectedSeconds).toBe(600);
  });

  it('returns null when there is no history', () => {
    const current = run({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z',
      finishedAt: undefined
    });
    expect(estimateRun(current, [], now, 3, 20)).toBeNull();
  });

  it('falls back to kind when groups samples are thin', () => {
    const current = run({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      groups: ['frontend-admissions'],
      startedAt: '2026-11-29T12:00:00.000Z',
      finishedAt: undefined
    });
    const eta = estimateRun(current, history, now, 3, 20);
    expect(eta?.basis).toBe('kind');
    expect(eta?.expectedSeconds).toBe(600);
  });
});

describe('estimateJob', () => {
  const now = new Date('2026-11-29T12:06:00.000Z');
  const history = [
    run({
      runId: 'h1',
      jobs: [
        job({
          id: 'backend-unit',
          conclusion: 'success',
          status: 'completed',
          durationSeconds: 180
        })
      ]
    }),
    run({
      runId: 'h2',
      jobs: [
        job({
          id: 'backend-unit',
          conclusion: 'success',
          status: 'completed',
          durationSeconds: 180
        })
      ]
    }),
    run({
      runId: 'h3',
      jobs: [
        job({
          id: 'backend-unit',
          conclusion: 'success',
          status: 'completed',
          durationSeconds: 180
        })
      ]
    })
  ];

  it('returns null for queued jobs and completed runs', () => {
    const current = run({
      runId: 'live',
      status: 'completed',
      jobs: [job({ id: 'x', status: 'queued' })]
    });
    expect(estimateRun(current, history, now, 3, 20)).toBeNull();
    expect(
      estimateJob(
        current,
        current.jobs[0] as (typeof current.jobs)[0],
        history,
        now,
        3,
        20
      )
    ).toBeNull();
  });

  it('ignores matching jobs that have no duration', () => {
    const thin = [
      run({
        runId: 'h0',
        jobs: [
          job({
            id: 'backend-unit',
            conclusion: 'success',
            status: 'completed'
          })
        ]
      })
    ];
    const current = run({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      jobs: [
        job({
          id: 'backend-unit',
          status: 'in_progress',
          startedAt: '2026-11-29T12:04:00.000Z'
        })
      ]
    });
    expect(
      estimateJob(
        current,
        current.jobs[0] as (typeof current.jobs)[0],
        thin,
        now,
        3,
        20
      )
    ).toBeNull();
  });

  it('keys remaining time by job.id', () => {
    const current = run({
      runId: 'live',
      status: 'in_progress',
      conclusion: null,
      startedAt: '2026-11-29T12:00:00.000Z',
      finishedAt: undefined,
      jobs: [
        job({
          id: 'backend-unit',
          name: 'backend unit + coverage gate',
          status: 'in_progress',
          startedAt: '2026-11-29T12:04:00.000Z'
        })
      ]
    });
    const eta = estimateJob(
      current,
      current.jobs[0] as (typeof current.jobs)[0],
      history,
      now,
      3,
      20
    );
    expect(eta).toEqual({
      expectedSeconds: 180,
      remainingSeconds: 60,
      sampleSize: 3,
      basis: 'groups'
    });
  });
});
