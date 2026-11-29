#!/usr/bin/env bash
# Best-effort POST of a run JSON payload to the laptop Actions-run list.
# Never fails the caller: missing server or token prints one skip line.
set -u
URL="${ACTIONS_RUN_LIST_URL:-http://127.0.0.1:8788/runs}"
TOKEN_FILE="${ACTIONS_RUNS_DIR:-$HOME/.rosetta/actions-runs}/token"
if [[ ! -s "$TOKEN_FILE" ]]; then
  echo "record-run: skip (no token at $TOKEN_FILE)" >&2
  exit 0
fi
TOKEN="$(tr -d '[:space:]' <"$TOKEN_FILE")"
PAYLOAD="${1:-}"
if [[ -z "$PAYLOAD" ]]; then
  echo "record-run: skip (empty payload)" >&2
  exit 0
fi
if ! curl -sS -m 2 -X POST "$URL" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" >/dev/null; then
  echo "record-run: skip (server down at $URL)" >&2
fi
exit 0
