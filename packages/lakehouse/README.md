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

## Share identical reads

Create one cache per report and data source when building the server. Provide
the caller's layer on every read. In this example two tabs loading the same
region at once share a query. Either tab can cancel independently.

```ts
import { makeQueryCache } from "@effective-analytics/lakehouse";

const makeOrders = makeQueryCache(
  (input: { readonly region: string }) =>
    SqlClient.use(
      (sql) => sql`
        SELECT COUNT(*) AS orders FROM main.sales.orders
        WHERE region = ${input.region}
      `,
    ),
  { capacity: 64, timeToLive: "15 seconds" },
);

const orders = await Effect.runPromise(makeOrders);
const read = (headers: ProxyHeaders, region: string, refresh = false) =>
  orders
    .get({ region }, { refresh })
    .pipe(Effect.provide(lake.asUser(headers)));
```

**Omit `timeToLive` to share only in-flight work.** A positive duration allows
successful results to outlive changes to data or grants. A hit skips the
warehouse permission check. Leave the TTL at zero when every subsequent
read must see current permissions. Enforce any application-specific access
rules before calling `get`, including on a cache hit.

- The key includes the workspace factory, viewer ID and a process-keyed digest
  of the forwarded token. Token rotation starts a new partition. An app
  workspace has its own partition for the lifetime of that acquired layer.
  Raw credentials and HTTP headers stay out of keys.
- Include all result-affecting inputs, such as a tenant, filter or cursor.
  Effect compares immutable inputs structurally. Share only immutable,
  materialized data. Keep writes, streams, signed URLs and SQL plans outside
  the cache.
- Capacity limits the entries retained per report across all viewers in
  this process. Active work stays joinable under eviction pressure. Put
  deadlines and concurrency limits inside the lookup. The last waiter
  leaving interrupts the lookup. Failures and cancellations expire immediately.
- `get(input, { refresh: true })` replaces a completed value or joins an
  active read. A failed refresh leaves no old value to serve. For a known
  change, `yield* orders.invalidate({ region })` under the caller's layer
  detaches that entry, including pending work. Existing callers can finish.
  `yield* orders.invalidateAll` clears every partition of this report in
  this process. Other processes have independent caches.

## Share results across replicas with Lakebase

Install `@effect/sql-pg` matching your Effect version. Run
[`src/query-cache.sql`](src/query-cache.sql) once as the database owner.
Grant the app role schema usage and only SELECT, INSERT, UPDATE and DELETE
on `public.effective_query_cache`. Restrict access to trusted app roles.
The application runs no DDL.

Build the cache under the app-owned `Lakebase.layer` described below.
Supply a secret from your secret manager with at least 32 random bytes.
Use the same secret, scope, namespace, TTL and capacity on every replica.

```ts
import { Config, Effect } from "effect";
import { lakehouse, type ProxyHeaders } from "@effective-analytics/lakehouse";
import { makeLakebaseQueryCache } from "@effective-analytics/lakehouse/lakebase";

const lake = lakehouse({ host, warehouseId, cacheScope: "sales-app" });
const makeOrders = Effect.gen(function* () {
  const cache = yield* makeLakebaseQueryCache(runOrders, {
    namespace: "main.sales.orders/totals-v2",
    secret: yield* Config.Redacted("REPORT_CACHE_SECRET"),
    input: report.contract.input,
    success: report.success,
    capacity: 64,
    timeToLive: "15 seconds",
  });
  return (headers: ProxyHeaders, input: typeof report.contract.input.Type) =>
    cache.get(input).pipe(Effect.provide(lake.asUser(headers)));
});
```

- A stable `cacheScope` explicitly links equivalent viewer factories. Host,
  warehouse, viewer ID, exact token, TTL and encoded input still partition
  reads. Without a scope, each factory remains separate. App layers always
  keep their own acquisition identity, including CLI profiles.
- Give each source and report a distinct namespace. Change its revision
  when the query, codec or permission rules change. Use lossless JSON
  codecs that distinguish every result-affecting input. The table stores
  keyed digests, random claim IDs, deadlines and AES-GCM encrypted results.
  Keys and authorization headers stay on the server.
- Every hit checks Lakebase. Only successful publication starts the fixed
  TTL. **A hit skips the warehouse grant check** until expiry or invalidation.
  Capacity counts completed results across replicas in the namespace.
  Publication removes expired rows. Schedule an expiry sweep separately
  if data must be physically removed while the app is idle.
- A miss claims the key for up to 120 seconds. Warehouse work has a
  90-second deadline. Local waiters share cancellation. Other replicas
  poll without holding a connection and can take over after failure,
  last local cancellation or lease expiry. A crash can delay takeover
  until expiry. Refresh joins a live claim. `invalidate(input)` removes one
  partition and `invalidateAll` clears the namespace across replicas.
  A detached query can finish for its callers but cannot refill the cache.
- Storage errors and unreadable payloads fail with `ServiceUnavailable`.
  Repair the connection or refresh an unreadable entry. A zero TTL uses
  local in-flight sharing only.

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
