#!/usr/bin/env bash
# Install per user. The recorder and login service survive worktree removal.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'Requires macOS launchd' >&2; exit 1; }
node -e "require('node:sqlite')"
label=com.comita.actions-run-list
domain="gui/$(id -u)"
home="$HOME/.rosetta/actions-run-list"
data="${ACTIONS_RUNS_DIR:-$HOME/.rosetta/actions-runs}"
plist="$HOME/Library/LaunchAgents/$label.plist"
[[ "$data" == /* ]] || { echo 'ACTIONS_RUNS_DIR must be absolute' >&2; exit 1; }
mkdir -p "$home" "$data" "$(dirname "$plist")"
stage=$(mktemp -d "$home/.build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
bun run build
bun build dist/index.js dist/cli.js --target=node --format=cjs \
  --outdir "$stage" --entry-naming '[name].cjs'
ln -s "$(node -p 'process.execPath')" "$stage/node"
cat > "$stage/record" <<'RECORDER'
#!/bin/bash
set -eu
dir="$(dirname "$0")"
if [[ -z "${ACTIONS_RUNS_DIR:-}" ]]; then
  export ACTIONS_RUNS_DIR="$(cat "$dir/data-dir")"
fi
exec "$dir/node" "$dir/cli.cjs" -
RECORDER
chmod 700 "$stage/record"
printf '%s' "$data" > "$stage/data-dir"

node - "$label" "$home" "$data" <<'PLIST' | plutil -convert xml1 -o "$stage/agent.plist" -
const [Label, dir, data] = process.argv.slice(2);
const log = data + '/dashboard.log';
console.log(JSON.stringify({
  Label, ProgramArguments: [dir + '/node', dir + '/index.cjs'],
  RunAtLoad: true, KeepAlive: true, ThrottleInterval: 5,
  EnvironmentVariables: {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    ACTIONS_RUNS_DIR: data,
    ACTIONS_RUN_LIST_PORT: process.env.ACTIONS_RUN_LIST_PORT || '8788'
  },
  StandardOutPath: log, StandardErrorPath: log
}));
PLIST
plutil -lint "$stage/agent.plist"
port="${ACTIONS_RUN_LIST_PORT:-8788}"
listener=$(lsof -nP -tiTCP:"$port" -sTCP:LISTEN || true)
owner=$(launchctl print "$domain/$label" 2>/dev/null | awk '/pid = / { print $3; exit }' || true)
if [[ -n "$listener" && "$listener" != "$owner" ]]; then
  echo "Port $port is in use. Stop the manual server before installing." >&2
  exit 1
fi
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
for file in node cli.cjs index.cjs data-dir record; do
  mv -f "$stage/$file" "$home/$file"
done
mv "$stage/agent.plist" "$plist"
launchctl bootstrap "$domain" "$plist"
for _ in {1..30}; do
  if curl -fs --max-time 1 "http://127.0.0.1:${ACTIONS_RUN_LIST_PORT:-8788}/health" >/dev/null; then
    echo "Dashboard installed. Recorder at $home/record"
    exit 0
  fi
  sleep 0.5
done
echo "Dashboard startup failed. Check $data/dashboard.log" >&2
exit 1
