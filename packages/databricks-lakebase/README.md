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

For record comments and saved filters, use [workbench-collaboration](../workbench-collaboration/).

## Connect as the app

For shared application state, install `@effect/sql-pg` and import `Lakebase`
from `@effective-analytics/databricks-lakebase/postgres`. Provide
`Lakebase.layer({ username, endpoint })` with an app workspace for automatic
credential refresh. For a static connection, supply `username`, `host` and
a redacted `password`. The pool opens lazily and rejects viewer workspaces.
[Taxi](../../apps/taxi-workbench/scripts/lakebase.ts) uses this pool for
database setup only.
