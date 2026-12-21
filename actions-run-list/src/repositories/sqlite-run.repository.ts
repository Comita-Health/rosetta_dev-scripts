import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inject, injectable } from 'inversify';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type { IRun, IRunListConfig } from '../types.js';

export interface IRunRepository {
  list(): Promise<IRun[]>;
  get(runId: string): Promise<IRun | undefined>;
  upsert(run: IRun): Promise<IRun>;
  update(
    runId: string,
    mutate: (current: IRun | undefined) => IRun
  ): Promise<IRun>;
  externalChange(): boolean;
  close(): void;
}

/** The dashboard and each recorder own independent SQLite connections. */
@injectable()
export class SqliteRunRepository implements IRunRepository {
  private readonly _db: DatabaseSync;
  private _version: number;

  constructor(@inject(ACTIONS_RUN_LIST_TOKENS.Config) config: IRunListConfig) {
    const dir = dirname(config.storePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    closeSync(openSync(config.storePath, 'a', 0o600));
    this._db = new DatabaseSync(config.storePath);
    try {
      this._db.exec('PRAGMA busy_timeout = 5000');
      this._transaction(() => {
        if (this._db.prepare('PRAGMA user_version').get()?.user_version === 0) {
          this._db.exec(
            'CREATE TABLE runs (id TEXT PRIMARY KEY, body TEXT NOT NULL)'
          );
          this._importHistory(join(dir, 'runs.jsonl'));
          this._db.exec('PRAGMA user_version = 1');
        }
      });
      this._version = this._dataVersion();
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    this._db.close();
  }

  externalChange(): boolean {
    const previous = this._version;
    this._version = this._dataVersion();
    return previous !== this._version;
  }

  async list(): Promise<IRun[]> {
    return this._db
      .prepare('SELECT body FROM runs')
      .all()
      .map(row => JSON.parse(String(row.body)) as IRun);
  }

  async get(runId: string): Promise<IRun | undefined> {
    return this._get(runId);
  }

  async upsert(run: IRun): Promise<IRun> {
    this._write(run);
    return run;
  }

  async update(
    runId: string,
    mutate: (current: IRun | undefined) => IRun
  ): Promise<IRun> {
    return this._transaction(() => {
      const current = this._get(runId);
      const next = mutate(current);
      if (next.runId !== runId) {
        throw new Error('Cannot change a run ID');
      }
      if (next !== current) {
        this._write(next);
      }
      return next;
    });
  }

  private _get(runId: string): IRun | undefined {
    const row = this._db
      .prepare('SELECT body FROM runs WHERE id = ?')
      .get(runId);
    return row === undefined
      ? undefined
      : (JSON.parse(String(row.body)) as IRun);
  }

  private _write(run: IRun): void {
    this._db
      .prepare(
        'INSERT INTO runs(id, body) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body'
      )
      .run(run.runId, JSON.stringify(run));
  }

  private _dataVersion(): number {
    return Number(this._db.prepare('PRAGMA data_version').get()?.data_version);
  }

  /** Acquire the writer lock before reading. No awaits or network calls under this lock. */
  private _transaction<T>(work: () => T): T {
    this._db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this._db.exec('COMMIT');
      return result;
    } catch (error) {
      this._db.exec('ROLLBACK');
      throw error;
    }
  }

  private _importHistory(path: string): void {
    if (existsSync(path) === false) {
      return;
    }
    for (const [index, line] of readFileSync(path, 'utf8')
      .split('\n')
      .entries()) {
      if (line.trim() === '') {
        continue;
      }
      let run: IRun | null;
      try {
        run = JSON.parse(line) as IRun | null;
      } catch {
        run = null;
      }
      if (
        typeof run?.runId !== 'string' ||
        run.runId.length === 0 ||
        !Array.isArray(run.jobs) ||
        !Array.isArray(run.progressNotes) ||
        !Array.isArray(run.groups)
      ) {
        console.error(
          `actions-run-list: skipping invalid runs.jsonl line ${index + 1}`
        );
        continue;
      }
      this._write(run);
    }
  }
}
