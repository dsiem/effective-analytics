# Databricks workspace

Use `@effective-analytics/databricks-workspace` to choose an app or viewer
identity once per request. A workspace supplies authenticated JSON and event
stream requests without requiring a SQL warehouse, Genie space or database.

```ts
import { Effect } from "effect";
import {
  Workspace,
  workspace,
  type ProxyHeaders,
} from "@effective-analytics/databricks-workspace";

const identity = workspace(host);
const currentUser = Workspace.use((client) =>
  client.request("/api/2.0/preview/scim/v2/Me"),
);
const onRequest = (headers: ProxyHeaders) =>
  currentUser.pipe(Effect.provide(identity.asUser(headers)));
```

## Run on behalf of a viewer

Enable [user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
and request the scopes your app uses, including `sql` for warehouse queries.
Viewers need warehouse access and the relevant Unity Catalog grants.

- Only accept [headers set by the Databricks Apps proxy](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/http-headers).
  Block direct access to the server. The layer trusts the proxy to pair
  `x-forwarded-user` with `x-forwarded-access-token`. It checks their form but
  cannot authenticate arbitrary headers sent by a browser.
- Build a fresh `asUser` layer per request. Missing or malformed credentials
  fail with `PermissionDenied` before the report runs. There is no app fallback.
  Keep tokens and request headers out of logs.
- Keep catalog reads, queries, streams and downloads inside the same layer.
  A later authenticated SQL page needs the same factory and viewer, and uses
  the new request's token. Do not share layers, prepared reports, result bytes
  or download links across viewers. Check ownership and current permissions
  before returning stored results or accepting a conversation ID.

## Compose services

- `yield* Workspace` exposes the principal and authenticated JSON and event
  stream requests. Use fixed workspace API paths controlled by your server.
- `viewerRequest(origin)` binds a server-configured HTTPS origin and reads
  the viewer token for each JSON request. Only use a trusted origin, never
  a URL supplied by the viewer.
- [`warehouseSession`](../databricks-sql/#run-a-warehouse-query-as-the-viewer-or-app)
  combines workspace identity with a SQL warehouse.
- [`genie(spaceId)`](../databricks-genie/#use-a-workspace-identity) returns
  chat, agent and download clients for the current workspace.
- [Lakebase](../databricks-lakebase/) resolves the viewer per Data API call.
  Its optional PostgreSQL pool requires an app workspace.
- `yield* job(definition)` from `@effective-analytics/databricks-workspace/jobs`
  submits and monitors runs as the chosen caller.
  The job's configured run-as identity determines who executes its tasks.
- `asApp` accepts a redacted token, OAuth client credentials (default scope
  `sql`), or a Databricks CLI profile for local development. Taxi explicitly
  uses `all-apis` for its shared workspace services.
- SQL and `Workspace.accessToken` preserve OAuth failures as `SqlError` with
  `reason.operation === "authenticate"`. Check that operation before reporting
  a warehouse permission or timeout error. Workspace HTTP requests wrap the
  same failure in `ServiceUnavailable` for the `auth` service.

## Bind a Databricks job

[Taxi](../../apps/taxi-workbench/server/src/analysis-runs.ts) calls
`job(definition)` in a workspace. For a custom transport, import `bindJob`
from `@effective-analytics/databricks-workspace/jobs` and supply two arguments.

1. A transport with an authenticated `request` and `statusOf(error)`. Return
   the HTTP status when available and `undefined` otherwise. The binding maps
   a forbidden request to `PermissionDenied` and a missing run to `JobRunNotFound`.
2. A `JobDefinition` with the job ID, a parameter codec, and a report reader.
   Encode inputs as string parameters and reserve `requested_by` for viewer
   attribution. The reader receives a validated run ID and returns an Effect
   of an Option. If you already use Workbench, its optional
   [SQL report reader](../workbench-core/#read-job-reports) implements this callback.

The binding calls the transport when you run an operation. Running the same
`list` Effect again fetches fresh history. If the job ID is `null`, operations
fail with `ServiceUnavailable` before calling the transport.

Reuse the request UUID when retrying `submit`. Use `list` for history rows
and `get` for the selected run's inputs and failure details. Call `result`
after success. An earlier read fails with `JobReportPending`.

Use `JobRunId` and `JobRunSummary` from
[`@effective-analytics/service-contracts/jobs`](../service-contracts/)
to validate external IDs and summaries. Install that package directly if
you import its schemas. Jobs requires no Workbench packages.
