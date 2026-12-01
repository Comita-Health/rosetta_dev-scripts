import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { inject, injectable } from 'inversify';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type { IRun, IRunListConfig } from '../types.js';

export interface IRunRepository {
  list(): Promise<IRun[]>;
  get(runId: string): Promise<IRun | undefined>;
  upsert(run: IRun): Promise<IRun>;
  update(
    runId: string,
    mutate: (current: IRun | undefined) => IRun | Promise<IRun>
  ): Promise<IRun>;
}

/**
 * Durable JSONL index under ~/.rosetta/actions-runs (not gitignored .tmp).
 * Compact rewrites the file from the in-memory map so a crash cannot
 * duplicate a runId.
 *
 * @remarks
 * Parallel deploy waves POST `/runs` together. Mutations share one
 * in-process queue, and each rewrite uses its own temp file. Two
 * `writeFile` calls on one scratch path splice snapshots: Node writes
 * the buffer in several chunks, and the second open truncates while the
 * first still has a stale offset. A line that is not JSON is skipped so
 * one torn row cannot blank the list.
 */
@injectable()
export class FileRunRepository implements IRunRepository {
  private _chain: Promise<void> = Promise.resolve();
  private readonly _loggedCorrupt = new Set<string>();

  constructor(
    @inject(ACTIONS_RUN_LIST_TOKENS.Config)
    private readonly _config: IRunListConfig
  ) {}

  async list(): Promise<IRun[]> {
    const map = await this._load();
    return [...map.values()];
  }

  async get(runId: string): Promise<IRun | undefined> {
    const map = await this._load();
    return map.get(runId);
  }

  async upsert(run: IRun): Promise<IRun> {
    return this._exclusive(async () => {
      const map = await this._load();
      map.set(run.runId, run);
      await this._compact(map);
      return run;
    });
  }

  /**
   * Read-modify-write one row while the store queue is held.
   * `mutate` sees the latest compact, including a POST that committed
   * after the caller loaded an earlier snapshot. Keep `runId` stable.
   */
  async update(
    runId: string,
    mutate: (current: IRun | undefined) => IRun | Promise<IRun>
  ): Promise<IRun> {
    return this._exclusive(async () => {
      const map = await this._load();
      const next = await mutate(map.get(runId));
      map.set(next.runId, next);
      await this._compact(map);
      return next;
    });
  }

  /**
   * Run `work` after the previous mutation settles. A rejection does not
   * stall later writes. Not re-entrant: `work` must not call back in.
   */
  private _exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this._chain.then(work, work);
    this._chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async _load(): Promise<Map<string, IRun>> {
    const map = new Map<string, IRun>();
    let raw: string;
    try {
      raw = await readFile(this._config.storePath, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return map;
      }
      throw err;
    }
    for (const line of raw.split('\n')) {
      if (line.trim().length === 0) {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this._noteCorrupt(`skipping corrupt line (${message})`);
        continue;
      }
      if (this._isRun(parsed) === false) {
        this._noteCorrupt('skipping line without runId');
        continue;
      }
      map.set(parsed.runId, parsed);
    }
    return map;
  }

  private _isRun(value: unknown): value is IRun {
    if (value === null || typeof value !== 'object') {
      return false;
    }
    const runId = (value as { runId?: unknown }).runId;
    return typeof runId === 'string' && runId.length > 0;
  }

  private _noteCorrupt(message: string): void {
    if (this._loggedCorrupt.has(message)) {
      return;
    }
    this._loggedCorrupt.add(message);
    console.error(`actions-run-list: ${message}`);
  }

  private async _compact(map: Map<string, IRun>): Promise<void> {
    await mkdir(dirname(this._config.storePath), { recursive: true });
    const body = [...map.values()].map(r => JSON.stringify(r)).join('\n');
    const contents = body.length === 0 ? '' : `${body}\n`;
    const tmp = [
      this._config.storePath,
      String(process.pid),
      randomBytes(4).toString('hex'),
      'tmp'
    ].join('.');
    try {
      await writeFile(tmp, contents, {
        encoding: 'utf8',
        flag: 'wx',
        flush: true
      });
      await rename(tmp, this._config.storePath);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }
}
