#!/usr/bin/env bash
# Best-effort POST of a run JSON payload to the laptop Actions-run list.
# Never fails the caller: missing server, token, or a rejected POST prints
# one skip line. HTTP errors are failures (`curl --fail`) and are retried,
# so one 500 does not count as a saved status.
# The token stays in a 0600 curl config file, never on argv (`ps`).
set -u
URL="${ACTIONS_RUN_LIST_URL:-http://127.0.0.1:8788/runs}"
TOKEN_FILE="${ACTIONS_RUNS_DIR:-$HOME/.rosetta/actions-runs}/token"
ATTEMPTS="${RECORD_RUN_ATTEMPTS:-5}"
RETRY_SECONDS="${RECORD_RUN_RETRY_SECONDS:-0.4}"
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
CURL_CFG="$(mktemp)"
chmod 600 "$CURL_CFG"
cleanup() { rm -f "$CURL_CFG"; }
trap cleanup EXIT
{
  printf 'header = "Authorization: Bearer %s"\n' "$TOKEN"
  printf 'header = "Content-Type: application/json"\n'
  printf 'fail\n'
  printf 'silent\n'
  printf 'show-error\n'
  printf 'max-time = 2\n'
} >"$CURL_CFG"
attempt=1
while true; do
  if curl --config "$CURL_CFG" -X POST "$URL" -d "$PAYLOAD"; then
    exit 0
  fi
  if [[ "$attempt" -ge "$ATTEMPTS" ]]; then
    echo "record-run: skip (server rejected POST at $URL)" >&2
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep "$RETRY_SECONDS"
done
