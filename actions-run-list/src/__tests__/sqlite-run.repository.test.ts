import 'reflect-metadata';
import { rmSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRunRepository } from '../repositories/sqlite-run.repository.js';
import type { IRun } from '../types.js';
import { run, testConfig } from './fixtures.js';

const createRepo = (dir: string): SqliteRunRepository =>
  new SqliteRunRepository(testConfig(join(dir, 'runs.sqlite')));

const dirs: string[] = [];
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('SqliteRunRepository', () => {
  it('shares committed runs across connections', async () => {
    const dir = tempDir('actions-runs-conn-');
    const a = createRepo(dir);
    const b = createRepo(dir);
    await a.upsert(run({ runId: 'r1', actor: 'from-a' }));
    const loaded = await b.get('r1');
    expect(loaded?.runId).toBe('r1');
    expect(loaded?.actor).toBe('from-a');
    expect(loaded).not.toHaveProperty('eta');
    await expect(a.get('missing')).resolves.toBeUndefined();
    expect(await b.list()).toHaveLength(1);
    expect(a.close()).toBeUndefined();
    expect(b.close()).toBeUndefined();
  });

  it('detects another connection after the initial poll', async () => {
    const dir = tempDir('actions-runs-version-');
    const a = createRepo(dir);
    const b = createRepo(dir);
    expect(a.externalChange()).toBe(false);
    await a.upsert(run({ runId: 'r1', actor: 'local' }));
    expect(a.externalChange()).toBe(false);
    expect(b.externalChange()).toBe(true);
    await b.upsert(run({ runId: 'r2', actor: 'remote' }));
    expect(a.externalChange()).toBe(true);
    expect(a.externalChange()).toBe(false);
    const ids = (await a.list()).map((item: IRun) => item.runId).sort();
    expect(ids).toEqual(['r1', 'r2']);
    a.close();
    b.close();
  });

  it('applies concurrent updates from two connections', async () => {
    const dir = tempDir('actions-runs-race-');
    const a = createRepo(dir);
    const b = createRepo(dir);
    await a.upsert(run({ runId: 'r1', actor: 'base' }));
    await Promise.all([
      a.update('r1', (current: IRun | undefined) =>
        run({
          runId: 'r1',
          actor: `${current?.actor ?? ''}+a`
        })
      ),
      b.update('r1', (current: IRun | undefined) =>
        run({
          runId: 'r1',
          actor: `${current?.actor ?? ''}+b`
        })
      )
    ]);
    const actor = (await a.get('r1'))?.actor ?? '';
    const bothApplied = actor === 'base+a+b' || actor === 'base+b+a';
    expect(bothApplied).toBe(true);
    a.close();
    b.close();
  });

  it('rolls back an update when the callback throws', async () => {
    const dir = tempDir('actions-runs-rollback-');
    const a = createRepo(dir);
    const b = createRepo(dir);
    await a.upsert(run({ runId: 'r1', actor: 'base' }));
    await a.upsert(run({ runId: 'r2', actor: 'other' }));
    expect(b.externalChange()).toBe(true);
    await expect(
      a.update('r1', () => {
        throw new Error('fail-update');
      })
    ).rejects.toThrow('fail-update');
    expect(b.externalChange()).toBe(false);
    expect((await b.get('r1'))?.actor).toBe('base');
    expect((await b.get('r2'))?.actor).toBe('other');
    a.close();
    b.close();
  });

  it('keeps uncommitted writes invisible until commit', async () => {
    const dir = tempDir('actions-runs-iso-');
    const a = createRepo(dir);
    const b = createRepo(dir);
    await a.upsert(run({ runId: 'r1', actor: 'base' }));
    expect(b.externalChange()).toBe(true);
    let during = true;
    await a.update('r1', () => {
      during = b.externalChange();
      return run({ runId: 'r1', actor: 'next' });
    });
    expect(during).toBe(false);
    expect(b.externalChange()).toBe(true);
    expect((await b.get('r1'))?.actor).toBe('next');
    a.close();
    b.close();
  });
});

describe('SqliteRunRepository jsonl migration', () => {
  it('imports sibling runs.jsonl on open and preserves the file', async () => {
    const dir = tempDir('actions-runs-migrate-');
    const jsonlPath = join(dir, 'runs.jsonl');
    const original =
      `${JSON.stringify(run({ runId: 'r1', actor: 'first' }))}\n` +
      'not-json\n' +
      `${JSON.stringify(run({ runId: 'r1', actor: 'second' }))}\n` +
      `${JSON.stringify(run({ runId: 'r2', actor: 'other' }))}\n`;
    writeFileSync(jsonlPath, original, 'utf8');
    const warn = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const a = createRepo(dir);
    try {
      const all = await a.list();
      expect(all).toHaveLength(2);
      const firstActor = all.find((item: IRun) => item.runId === 'r1')?.actor;
      const secondActor = all.find((item: IRun) => item.runId === 'r2')?.actor;
      expect(firstActor).toBe('second');
      expect(secondActor).toBe('other');
      expect(readFileSync(jsonlPath, 'utf8')).toBe(original);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      a.close();
    }
  });

  it('keeps post-migration writes after restart', async () => {
    const dir = tempDir('actions-runs-once-');
    const jsonlPath = join(dir, 'runs.jsonl');
    const original = `${JSON.stringify(run({ runId: 'r1', actor: 'from-jsonl' }))}\n`;
    writeFileSync(jsonlPath, original, 'utf8');
    const first = createRepo(dir);
    expect((await first.get('r1'))?.actor).toBe('from-jsonl');
    await first.upsert(run({ runId: 'r1', actor: 'from-sqlite' }));
    await first.upsert(run({ runId: 'r2', actor: 'added' }));
    first.close();
    const second = createRepo(dir);
    expect((await second.get('r1'))?.actor).toBe('from-sqlite');
    expect((await second.get('r2'))?.actor).toBe('added');
    expect(await second.list()).toHaveLength(2);
    expect(readFileSync(jsonlPath, 'utf8')).toBe(original);
    second.close();
  });
});
