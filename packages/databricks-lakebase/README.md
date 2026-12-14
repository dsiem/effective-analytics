# Databricks Lakebase

Use the Data API to call PostgreSQL functions as the current viewer.
For database setup or app-owned data, use the [PostgreSQL pool](#connect-as-the-app).
Only the pool needs `@effect/sql-pg`. Neither entry point needs a SQL warehouse or Genie.

## Call Lakebase as the viewer

```ts
import * as DataApi from "@effective-analytics/databricks-lakebase/data-api";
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
import * as DataApi from "@effective-analytics/databricks-lakebase/data-api";
import {
  recordComments,
  savedFilters,
} from "@effective-analytics/databricks-lakebase/collaboration";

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
import { installCollaboration } from "@effective-analytics/databricks-lakebase/collaboration-setup";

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

## Connect as the app

For shared application state, install `@effect/sql-pg` and import `Lakebase`
from `@effective-analytics/databricks-lakebase/postgres`. Provide
`Lakebase.layer({ username, endpoint })` with an app workspace for automatic
credential refresh. For a static connection, supply `username`, `host` and
a redacted `password`. The pool opens lazily and rejects viewer workspaces.
[Taxi](../../apps/taxi-workbench/scripts/lakebase.ts) uses this pool for
database setup only.
