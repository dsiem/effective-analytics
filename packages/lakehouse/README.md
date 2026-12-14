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
  [Taxi](../../apps/taxi-workbench/scripts/lakebase.ts) uses this pool for
  database setup only.

## Call Lakebase as the viewer

```ts
import * as DataApi from "@effective-analytics/lakehouse/lakebase/data-api";
import { Effect, Schema } from "effect";

const notes = Effect.all({
  list: DataApi.rpc("list_notes", {
    output: Schema.Array(Schema.String),
  }),
  add: DataApi.rpc("add_note", {
    parameter: "draft",
    input: Schema.Struct({ id: Schema.String, body: Schema.NonEmptyString }),
    output: Schema.String,
  }),
});
```

Build the methods once with
`const { list, add } = yield* notes.pipe(Effect.provide(DataApi.layer(url)))`.
In an Effect HTTP handler use `yield* list()` or `yield* add({ id, body })`.
By default each call
uses the current request's forwarded OAuth token. Serve only behind the
trusted Apps proxy. Viewers need the `postgres` user scope and database grants.

For a single-user development server bound to loopback, use
`DataApi.layer(url, { localProfile: "taxi-viewer" })`. An empty profile
string selects the default CLI login. This mode obtains the user's OAuth
token from `databricks auth token` and ignores incoming proxy headers.
Choose the mode at startup. Never fall back to a local profile if the proxy
token is missing. Both modes use the same [provisioned viewer roles](../../apps/taxi-workbench/DEPLOYMENT.md#provision-viewers)
and database policies.

The Data API entry point shares the workspace transport and has no PostgreSQL
driver dependency. The default schema is `public`. To select a different
schema use `DataApi.layer(url, { schema: "notes" })`. See
[writebacks](../../docs/writebacks.md) for field mapping and retry semantics
and the [review setup guide](../../apps/starter/README.md#host-reviews-in-lakebase)
for grants and policies.

## Add comments and saved filters

Use these server-side capabilities when a viewer should be able to comment on a
record or save a private or shared query. Configure them once when building
your HTTP handlers.

```ts
import { Effect, Schema } from "effect";
import * as DataApi from "@effective-analytics/lakehouse/lakebase/data-api";
import {
  recordComments,
  savedFilters,
} from "@effective-analytics/lakehouse/lakebase/collaboration";

const Order = Schema.Struct({
  reference: Schema.String,
  remaining: Schema.Int,
});
const orders = Effect.all({
  comments: recordComments(Order, (order) => order.reference),
  filters: savedFilters(Schema.Struct({ region: Schema.String })),
}).pipe(Effect.provide(DataApi.layer(url)));
```

At startup, bind `const { comments, filters } = yield* orders`.
Inside a request, call the operations with application values. The client
uses the configured credential source when the Effect runs. Generate a UUID once
per new comment or filter and keep it through retries.

```ts
const followUp = Effect.fn(function* (commentId: string, filterId: string) {
  const note = yield* comments.add({
    id: commentId,
    record: { reference: "A-17", remaining: 6 },
    body: "Expedite",
  });
  const saved = yield* filters.save({
    id: filterId,
    title: "Follow up",
    body: "",
    filters: { region: "EMEA" },
    visibility: "private",
    version: null,
  });
  return { note, saved };
});
```

- `comments.counts(ids)` and `comments.list({ recordId, cursor })` read shared
  threads. Retrying the same author, ID, record key and body returns the
  original snapshot even if the record has changed.
- `filters.list({ q, ids, cursor })` accepts any subset of the search fields.
  Both lists return `{ rows, nextCursor }`. Omit the cursor for the first page.
- Edit with `filters.save` using the current version. Pin with
  `filters.pin({ id, version, pinned: true })`. Delete with
  `filters.remove({ id, version })`. Only the creator can change a shared filter.
  Replaying the latest identical write succeeds. A stale edit returns
  `SavedFilterConflict`. Deletion erases the content and retains an owner,
  ID and version for retries.

### Install the database functions

Use **one collaboration store per dedicated database**. The public functions,
viewer directory and application policies belong to that store. Pick a stable
application key and keep it across deployments. Run setup as the table owner
with an Effect PostgreSQL client. Expose only `public` through the Data API.

```ts
import { installCollaboration } from "@effective-analytics/lakehouse/lakebase/collaboration-setup";

const setup = installCollaboration(sql, {
  application: "orders",
  policies: installOrderPolicies,
});
```

Setup creates `record_comments`, `saved_filters` and the viewer directory in
the private `ea_collaboration` schema, plus five invoker functions in `public`.
The optional `policies` function receives the same SQL client and runs inside
the setup transaction. A failure rolls back the entire installation. Repeating
setup with the same key is safe. A different key fails with
`CollaborationDatabaseConflict` before the policies run. The key guards against
accidental provisioning. PostgreSQL roles control access at runtime.
See [Taxi's installer](../../apps/taxi-workbench/scripts/lakebase-schema.ts).
Configure the
`postgres` user scope and
[provision each viewer](../../apps/taxi-workbench/DEPLOYMENT.md#provision-viewers)
before accepting requests.

PostgreSQL enforces attribution, shared reads, private ownership and allowed
changes. The application defines the JSON shapes. Direct Data API callers
can skip TypeScript validation, so add database constraints or restrictive
policies for your record and filter shapes before granting access. See
[Taxi's policies](../../apps/taxi-workbench/scripts/collaboration-policy.ts)
and [HTTP handlers](../../apps/taxi-workbench/server/src/collaboration.ts).
Comments are shared across provisioned viewers. For records with narrower
visibility, add matching read and insert policies on the comment table.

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
