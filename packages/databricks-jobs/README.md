# Databricks Jobs

Use `@effective-analytics/databricks-jobs` to submit a job, browse its ten
most recent runs and check a specific run. It depends on
[Workspace](../databricks-workspace/) and Effect. You can use it without
a SQL warehouse or Workbench.

## Bind a job on the server

```ts
import { Effect, Schema } from "effect";
import { job } from "@effective-analytics/databricks-jobs";

const parameters = Schema.Struct({
  region: Schema.String,
  minimum: Schema.NumberFromString,
});

const start = Effect.fn(function* (requestId: string, viewer: string) {
  const runs = yield* job({ jobId: 42, parameters });
  const { id } = yield* runs.submit(
    { requestId, input: { region: "EMEA", minimum: 10 } },
    viewer,
  );
  return yield* runs.get(id);
});
```

Provide the caller's Workspace layer to the program. Derive `viewer` from
trusted identity, or pass `null` for unattributed runs. The client reserves
`requested_by` for this value. The job's configured run-as identity determines
who executes its tasks.

Reuse the request ID and inputs on retries. The job ID, request ID and
sorted string parameters determine the idempotency token. Running
`yield* runs.list` again fetches fresh history. `runs.get(id)` checks both
the configured job ID and the requested run ID. A mismatch or HTTP 404
returns `JobRunNotFound`. HTTP 403 returns `PermissionDenied`.

For custom HTTP, use `bindJob({ request, statusOf }, { jobId, parameters })`.
Return the HTTP status from `statusOf(error)` when available. With a null job ID,
operations fail with `ServiceUnavailable` before making a request.

## Validate links and display status

Import `JobRunId`, `JobRunIdFromString`, `JobRunReference`, `JobRunState`,
`JobRunSummary` and `jobRunDetails(input)` from
`@effective-analytics/databricks-jobs/contracts`. This entry point works in
the browser. It contains no Node crypto or credential code.

## Read an application report

The job client knows whether a run succeeded. Your application knows where
the output lives and what a missing report means. [Taxi](../../apps/taxi-workbench/server/src/analysis-runs.ts)
calls `runs.get(id)` on each report request and reads its warehouse table
only after a successful run. Submit, list and get work even when report
storage is unavailable.
