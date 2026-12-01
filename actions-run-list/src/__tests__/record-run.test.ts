import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(__dirname, '..', '..', 'scripts', 'record-run.sh');

const runRecord = (
  curlScript: string
): { status: number | null; stderr: string; calls: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'record-run-'));
  const curl = join(dir, 'curl');
  const log = join(dir, 'calls');
  writeFileSync(curl, curlScript.replaceAll('__LOG__', log), 'utf8');
  chmodSync(curl, 0o755);
  writeFileSync(join(dir, 'token'), 'secret-token\n', { mode: 0o600 });
  const result = spawnSync('bash', [script, '{"runId":"r1"}'], {
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      ACTIONS_RUNS_DIR: dir,
      ACTIONS_RUN_LIST_URL: 'http://127.0.0.1:9/runs',
      RECORD_RUN_ATTEMPTS: '3',
      RECORD_RUN_RETRY_SECONDS: '0'
    }
  });
  return {
    status: result.status,
    stderr: result.stderr.toString(),
    calls: readFileSync(log, 'utf8')
  };
};

describe('record-run.sh', () => {
  it('retries an HTTP failure and then records the run', () => {
    const result = runRecord(`#!/bin/bash
printf '%s\\n' "$1" >> "__LOG__"
lines=$(wc -l < "__LOG__" | tr -d ' ')
if [[ "$lines" -lt 2 ]]; then
  exit 22
fi
exit 0
`);
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('secret-token');
    expect(result.calls.trim().split('\n')).toHaveLength(2);
    expect(result.stderr).not.toContain('skip');
  });

  it('skips after the last rejected POST and still exits 0', () => {
    const result = runRecord(`#!/bin/bash
printf '%s\\n' "$1" >> "__LOG__"
exit 22
`);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('record-run: skip (server rejected POST');
    expect(result.stderr).not.toContain('secret-token');
    expect(result.calls.trim().split('\n')).toHaveLength(3);
  });
});
