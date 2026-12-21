import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createApp, loadConfig } from './composition.js';
import { parseRun } from './utils/parse-run.js';

const main = async (): Promise<void> => {
  const arg = process.argv[2];
  if (arg === undefined) {
    throw new Error('usage: record <json-file-or-->');
  }
  const payload = parseRun(readFileSync(arg === '-' ? 0 : arg, 'utf8'));
  // The local writer uses filesystem permissions and never reads or creates a token.
  const app = createApp(
    loadConfig({ ...process.env, ACTIONS_RUN_LIST_TOKEN: '' })
  );
  try {
    const run = await app.service.record(payload);
    process.stdout.write(JSON.stringify({ ok: true, run }));
  } finally {
    app.close();
  }
};

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
