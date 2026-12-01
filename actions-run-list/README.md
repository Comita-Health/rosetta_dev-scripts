# actions-run-list

Laptop Actions-like run list for local-mode CI and sandbox deploys
([PRD-0023](https://github.com/Comita-Health/comita_docs/blob/build-env/dev/docs/product/PRD-0023-actions-run-list.md),
[Comita-Health/rosetta_dev-scripts#137](https://github.com/Comita-Health/rosetta_dev-scripts/issues/137)).

Leave this process running while you use `local-ci.sh` / `deploy.sh`.

```bash
# from the rosetta_dev-scripts repo root
bun run --filter actions-run-list start
# open http://127.0.0.1:8788/
```

Binds **127.0.0.1** only. POST `/runs` requires the token in
`~/.rosetta/actions-runs/token` (`Authorization: Bearer …` or
`X-Actions-Run-Token`). If the server is down or rejects the POST, emitters retry briefly, then
skip with one line and do not fail the gate. A finished run stays
finished when a late heartbeat still says it is running.

The HTML page opens `ws://127.0.0.1:8788/ws` and replaces `<main>`
when a POST or CloudFormation tick publishes a snapshot. Each run and
job shows when it started: `startedAt` stays UTC ISO-8601 in the store
and in `<time datetime>`, and the page formats that instant in the
operator’s local 12-hour time with AM/PM. The AWS Function URL entry
(`lambda.ts`) stays HTTP-only.

Durable store: `~/.rosetta/actions-runs/runs.jsonl` (not `.tmp/`).
Rewrites are serialized in-process and each one uses a unique temp file,
so parallel deploy POSTs cannot splice two snapshots into one line. A
line that is not valid JSON is skipped; it does not blank the page.
A local CI run whose jobs have all finished is marked completed. One
that goes quiet between steps is cancelled, so a dead process does not
keep spinning. A step that is still running is left in progress.

Record a run (best-effort):

```bash
bash actions-run-list/scripts/record-run.sh '{"runId":"…","kind":"local-ci",…}'
```

AWS lift is a later PR: swap `IRunRepository` to Dynamo and attach
an API Gateway WebSocket (or keep polling) in place of laptop `/ws`.
`ILiveUpdateRepository` is the port.
