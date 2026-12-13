# Effective Lakehouse

Run the same Effect SQL program as a Databricks Apps viewer or as an app service
principal. Choose the identity where the request enters the server. The report
only needs `SqlClient`.

```ts
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { lakehouse, type ProxyHeaders } from "@effective-analytics/lakehouse";

const lake = lakehouse({ host, warehouseId });
const report = SqlClient.use((sql) => sql`SELECT current_user() AS viewer`);

const onRequest = (headers: ProxyHeaders) =>
  report.pipe(Effect.provide(lake.asUser(headers)));

const scheduled = report.pipe(
  Effect.provide(lake.asApp({ clientId, clientSecret: Redacted.make(secret) })),
);
```

Create `lake` once with the workspace hostname and SQL warehouse ID from server
configuration. Pass the Node request's `headers` to `onRequest`. See the
[Coffee Shop report](../../apps/coffee-shop/src/report.ts) for an example
that plans and runs a typed query in one request.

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

Both layers provide `Workspace`, `DatabricksClient` and `SqlClient`. For a server
without SQL, use `workspace(host)` with the same `asUser` and `asApp` methods.

The lower-level `warehouse({ warehouseId }).pipe(Layer.provide(identity))`
also exposes the workspace alongside the SQL client. If a custom service
returns a client for later use, keep its workspace in scope with
`Layer.provideMerge`. App-owned pages require the original app workspace at
execution. [Coffee Shop](../../apps/coffee-shop/src/report.ts) builds that
context once and provides it for both preparation and execution.

- `yield* Workspace` exposes the principal and authenticated JSON and event
  stream requests. Use fixed workspace API paths controlled by your server.
- `yield* genie(spaceId)` returns chat, agent and download clients.
- `yield* job(definition)` submits and monitors runs as the chosen caller.
  The job's configured run-as identity determines who executes its tasks.
- `asApp` accepts a redacted token, OAuth client credentials (default scope
  `sql`), or a Databricks CLI profile for local development. Taxi explicitly
  uses `all-apis` for its shared workspace services.
- SQL and `Workspace.accessToken` preserve OAuth failures as `SqlError` with
  `reason.operation === "authenticate"`. Check that operation before reporting
  a warehouse permission or timeout error. Workspace HTTP requests wrap the
  same failure in `ServiceUnavailable` for the `auth` service.
- For shared application state, install `@effect/sql-pg` and import `Lakebase`
  from `@effective-analytics/lakehouse/lakebase`. Provide
  `Lakebase.layer({ username, endpoint })` with an app workspace for automatic
  credential refresh. For a static connection, supply `username`, `host` and
  a redacted `password`. The pool opens lazily and rejects viewer workspaces.
  [Taxi](../../apps/taxi-workbench/server/src/lakebase.ts) uses this model.

## Verify two users

From the repository root, build the dependencies and run the local tests.

```sh
pnpm --filter @effective-analytics/lakehouse... run build
pnpm --filter @effective-analytics/lakehouse test
```

The [permission test](test/permissions.test.ts) simulates the Databricks HTTP
endpoint. PostgreSQL in PGlite enforces the grants and row policy. Alice sees
pens and can read payroll. Bob sees paper and receives an authorization error
on the same payroll query.

For a read-only check on a real warehouse, set `DATABRICKS_HOST`,
`DATABRICKS_WAREHOUSE_ID` and `LAKEHOUSE_TEST_TABLE` (catalog.schema.table).
Supply `LAKEHOUSE_READER_TOKEN` and `LAKEHOUSE_RESTRICTED_TOKEN` through your
secret manager. Both users must be able to query the warehouse. Give both
access to the catalog and schema and grant only the reader SELECT on the table.

```sh
pnpm --filter @effective-analytics/lakehouse run smoke:live
```

The check compares `current_user()` for two concurrent sessions, then requires
one successful read and one authorization denial. It supplies the two tokens
directly to the layer, so verifying proxy forwarding and consent still requires
opening the deployed app as each viewer.
