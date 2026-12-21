# actions-run-list

Laptop Actions-like run list for local-mode CI and sandbox deploys
([PRD-0023](https://github.com/Comita-Health/comita_docs/blob/build-env/dev/docs/product/PRD-0023-actions-run-list.md),
[Comita-Health/rosetta_dev-scripts#137](https://github.com/Comita-Health/rosetta_dev-scripts/issues/137)).

## Install on macOS

Stop any manual dashboard on port 8788 first. From the repo root with
Bun and Node 24, run these commands once and after updates.

```bash
bun install --frozen-lockfile
bash actions-run-list/scripts/install-dashboard.sh
open http://127.0.0.1:8788/
```

The installer builds into `~/.rosetta/actions-run-list` independently
of the checkout. It links the active Node executable. Rerun it when
removing that Node version. The user LaunchAgent starts the loopback
server at login and restarts it after an exit. For foreground development
with a separate store, use a separate port.

```bash
launchctl print "gui/$(id -u)/com.comita.actions-run-list"
tail -n 20 ~/.rosetta/actions-runs/dashboard.log
ACTIONS_RUNS_DIR="$(mktemp -d)" ACTIONS_RUN_LIST_PORT=8789 bun run --filter actions-run-list start
```

To stop the service until login, run
`launchctl bootout "gui/$(id -u)/com.comita.actions-run-list"`.
Remove `~/Library/LaunchAgents/com.comita.actions-run-list.plist` after
bootout to disable login startup permanently. The writer still works.

## Recording

The installed recorder reads one JSON payload on stdin. Updated
`record-run.sh` scripts use it even while the server is offline.
It shares validation and merge logic with the HTTP endpoint.
An explicit `ACTIONS_RUN_LIST_URL`, a missing installation, or a
failed local write selects HTTP. Older checkouts always use HTTP
and may miss updates during downtime. Reporting is best effort.
`POST /runs` requires the token in `~/.rosetta/actions-runs/token`
via Bearer authorization or `X-Actions-Run-Token`.

The SQLite store is `~/.rosetta/actions-runs/runs.sqlite`.
An absolute `ACTIONS_RUNS_DIR` at installation selects a different
directory for both processes. First open atomically imports valid
`runs.jsonl` rows once, retaining the original file. Inspect any
skipped line numbers in the log or recorder stderr. Each writer locks
before reading and merging the run, preserving parallel job results.
A finished run stays finished after a late heartbeat.

The HTML page opens `ws://127.0.0.1:8788/ws` and replaces `<main>`
after HTTP updates, external SQLite commits (checked every second),
or CloudFormation ticks (every 15 seconds). Each run and
job shows when it started: `startedAt` stays UTC ISO-8601 in the store
and in `<time datetime>`, and the page formats that instant in the
operator’s local 12-hour time with AM/PM. The AWS Function URL entry
(`lambda.ts`) stays HTTP-only.

A local CI run whose jobs have all finished is marked completed. One
that goes quiet between steps is cancelled, so a dead process does not
keep spinning. A step that is still running is left in progress.

Test with temporary data from the repo root.

```bash
bash actions-run-list/scripts/test-offline.sh
```

AWS lift is a later PR: swap `IRunRepository` to Dynamo and attach
an API Gateway WebSocket (or keep polling) in place of laptop `/ws`.
`ILiveUpdateRepository` is the port.
