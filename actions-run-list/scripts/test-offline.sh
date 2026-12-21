#!/usr/bin/env bash
# Exercise real process boundaries with an isolated home and no live dashboard.
set -euo pipefail
cd "$(dirname "$0")/.."
node_bin=$(command -v node)
bun run build
tmp="$(mktemp -d)"
server=''
cleanup() {
  if [[ -n "$server" ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
export HOME="$tmp"
export ACTIONS_RUNS_DIR="$tmp/history"
export ACTIONS_RUN_LIST_PORT=0
unset ACTIONS_RUN_LIST_URL
recorder="$HOME/.rosetta/actions-run-list/record"
mkdir -p "$(dirname "$recorder")"
printf '#!/bin/bash\nexec "%s" "%s/dist/cli.js" -\n' "$node_bin" "$PWD" > "$recorder"
chmod +x "$recorder"
emitter="${1:-scripts/record-run.sh}"
pids=()
for i in {1..16}; do
  bash "$emitter" '{"runId":"offline","jobs":[{"id":"job-'$i'","name":"job-'$i'","status":"in_progress","conclusion":null}]}' &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
test ! -e "$ACTIONS_RUNS_DIR/token"
node dist/index.js >"$tmp/log" &
server=$!
for _ in {1..60}; do
  if grep -q 'listening on' "$tmp/log"; then break; fi
  sleep 0.1
done
url="$(awk '/listening on/{print $NF}' "$tmp/log")"
node --input-type=module - "$url" "$emitter" <<'JS'
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
const [, , url, emitter] = process.argv;
const { runs } = await (await fetch(url + '/runs')).json();
assert.equal(runs.length, 1);
assert.equal(new Set(runs[0].jobs.map(j => j.id)).size, 16);
const socket = new WebSocket(url.replace('http:', 'ws:') + '/ws');
const timer = setTimeout(() => { throw Error('No live update'); }, 6000);
let sent = false;
socket.onmessage = event => {
  if (!sent) {
    sent = true;
    execFileSync('bash', [emitter, '{"runId":"live","currentStep":"live-change","kind":"sandbox-deploy"}']);
  } else if (event.data.includes('live-change')) {
    clearTimeout(timer);
    socket.close();
    console.log('PASS: offline parallel writers, dashboard restart, live deploy update');
  }
};
JS
