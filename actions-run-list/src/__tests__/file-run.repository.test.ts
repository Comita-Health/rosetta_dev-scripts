import 'reflect-metadata';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).to(FileRunRepository);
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

describe('FileRunRepository concurrent writes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'actions-runs-race-'));
  const storePath = join(dir, 'runs.jsonl');

  const repo = (): FileRunRepository => {
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig(storePath));
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).to(FileRunRepository);
    return container.get(ACTIONS_RUN_LIST_TOKENS.RunRepository);
  };

  it('loads valid runs when a later line is not JSON', async () => {
    const torn = 'nds":740,"currentStep":"frontend:contracts"}';
    writeFileSync(
      storePath,
      `${JSON.stringify(run({ runId: 'ok' }))}\n${torn}\n`,
      'utf8'
    );
    const loaded = await repo().list();
    expect(loaded.map(r => r.runId)).toEqual(['ok']);
  });

  it('applies overlapping updates without dropping the first', async () => {
    const isolated = join(dir, 'updates.jsonl');
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig(isolated));
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).to(FileRunRepository);
    const a = container.get(
      ACTIONS_RUN_LIST_TOKENS.RunRepository
    ) as FileRunRepository;
    await a.upsert(run({ runId: 'r1', actor: 'base' }));
    await Promise.all([
      a.update('r1', async current => {
        await new Promise<void>(resolve => {
          setTimeout(resolve, 30);
        });
        return run({
          runId: 'r1',
          actor: `${current?.actor ?? ''}+a`
        });
      }),
      a.update('r1', async current =>
        run({
          runId: 'r1',
          actor: `${current?.actor ?? ''}+b`
        })
      )
    ]);
    const loaded = await a.get('r1');
    expect(loaded?.actor).toBe('base+a+b');
  });

  it('keeps every line valid when two upserts overlap', async () => {
    const isolated = join(dir, 'overlap.jsonl');
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig(isolated));
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunRepository).to(FileRunRepository);
    const a = container.get(
      ACTIONS_RUN_LIST_TOKENS.RunRepository
    ) as FileRunRepository;
    const step = 's'.repeat(64 * 1024);
    await Promise.all([
      a.upsert(run({ runId: 'r1', currentStep: step })),
      a.upsert(run({ runId: 'r2', currentStep: `${step}y` }))
    ]);
    const lines = readFileSync(isolated, 'utf8')
      .split('\n')
      .filter(line => line.length > 0);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
    const ids = (await a.list()).map(r => r.runId).sort();
    expect(ids).toEqual(['r1', 'r2']);
  });
});
