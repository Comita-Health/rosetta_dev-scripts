import type { IRunUpsert } from '../types.js';

/** CLI and HTTP accept the same partial run updates. */
export const parseRun = (raw: string): IRunUpsert => {
  let input: IRunUpsert | null;
  try {
    input = JSON.parse(raw) as IRunUpsert | null;
  } catch {
    throw new Error('invalid json');
  }
  if (typeof input?.runId !== 'string' || input.runId.trim() === '') {
    throw new Error('runId required');
  }
  for (const key of ['jobs', 'groups', 'progressNotes', 'hosts'] as const) {
    if (input[key] !== undefined && Array.isArray(input[key]) === false) {
      throw new Error(`invalid ${key}`);
    }
  }
  return input;
};
