import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { inject, injectable } from 'inversify';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type { IRun, IRunListConfig } from '../types.js';

export interface IRunRepository {
  list(): Promise<IRun[]>;
  get(runId: string): Promise<IRun | undefined>;
  upsert(run: IRun): Promise<IRun>;
}

/**
 * Durable JSONL index under ~/.rosetta/actions-runs (not gitignored .tmp).
 * Compact rewrites the file from the in-memory map so a crash cannot
 * duplicate a runId.
 */
@injectable()
export class FileRunRepository implements IRunRepository {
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
    const map = await this._load();
    map.set(run.runId, run);
    await this._compact(map);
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
      const run = JSON.parse(line) as IRun;
      map.set(run.runId, run);
    }
    return map;
  }

  private async _compact(map: Map<string, IRun>): Promise<void> {
    await mkdir(dirname(this._config.storePath), { recursive: true });
    const body = [...map.values()].map(r => JSON.stringify(r)).join('\n');
    const tmp = `${this._config.storePath}.tmp`;
    await writeFile(tmp, body.length === 0 ? '' : `${body}\n`, 'utf8');
    await rename(tmp, this._config.storePath);
  }
}
