import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { loadConfig } from './composition.js';

const usage = (): never => {
  console.error(
    'usage: bun run --filter actions-run-list record -- <json-file-or-->'
  );
  process.exit(2);
};

const main = async (): Promise<void> => {
  const arg = process.argv[2];
  if (arg === undefined) {
    usage();
  }
  const raw = arg === '-' ? readFileSync(0, 'utf8') : readFileSync(arg, 'utf8');
  const config = loadConfig();
  const url = `http://${config.bindHost}:${config.port}/runs`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.token}`
      },
      body: raw
    });
    const text = await res.text();
    if (res.ok === false) {
      console.error(`record-run: HTTP ${res.status} ${text}`);
      process.exit(1);
    }
    process.stdout.write(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`record-run: skip (${message})`);
    process.exit(0);
  }
};

main().catch(err => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(message);
  process.exit(1);
});
