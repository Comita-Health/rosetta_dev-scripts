import 'reflect-metadata';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Container } from 'inversify';
import { FileRunRepository } from '../repositories/file-run.repository.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import { run, testConfig } from './fixtures.js';

describe('FileRunRepository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'actions-runs-'));
  const storePath = join(dir, 'runs.jsonl');

  const repo = (): FileRunRepository => {
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig(storePath));
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).to(FileRunRepository);
    return container.get(ACTIONS_RUN_LIST_TOKENS.RunRepository);
  };

  it('persists and reloads a run without computing ETA', async () => {
    const a = repo();
    await a.upsert(run({ runId: 'r1' }));
    const b = repo();
    const loaded = await b.get('r1');
    expect(loaded?.runId).toBe('r1');
    expect(loaded).not.toHaveProperty('eta');
    const text = readFileSync(storePath, 'utf8');
    expect(text.split('\n').filter(l => l.length > 0)).toHaveLength(1);
  });

  it('rethrows unexpected read errors', async () => {
    const blocked = join(dir, 'blocked-dir');
    mkdirSync(blocked);
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig(blocked));
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.RunRepository)
      .to(FileRunRepository);
    const blockedRepo = container.get(
      ACTIONS_RUN_LIST_TOKENS.RunRepository
    ) as FileRunRepository;
    await expect(blockedRepo.list()).rejects.toThrow();
  });

  it('returns undefined for a missing run', async () => {
    const a = repo();
    await expect(a.get('missing')).resolves.toBeUndefined();
  });

  it('compacts duplicate runIds to one row', async () => {
    const a = repo();
    await a.upsert(run({ runId: 'r1', actor: 'first' }));
    await a.upsert(run({ runId: 'r1', actor: 'second' }));
    const all = await a.list();
    expect(all).toHaveLength(1);
    expect(all[0]?.actor).toBe('second');
  });
});
