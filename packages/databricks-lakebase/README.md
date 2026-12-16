# Databricks Lakebase

Use the Data API to call PostgreSQL functions as the current viewer.
For database setup or app-owned data, use the [PostgreSQL pool](#connect-as-the-app).
Only the pool needs `@effect/sql-pg`. Neither entry point needs a SQL warehouse or Genie.

## Call Lakebase as the viewer

```ts
import { Lakebase } from "@effective-analytics/databricks-lakebase";
import { Effect, Schema } from "effect";

const notes = Effect.all({
  list: Lakebase.method("list_notes", {
    output: Schema.Array(Schema.String),
  }),
  add: Lakebase.method("add_note", {
    input: Schema.Struct({ id: Schema.String, body: Schema.NonEmptyString }),
    output: Schema.String,
  }),
});
```

Build the methods once with
`const { list, add } = yield* notes.pipe(Effect.provide(Lakebase.layer(url)))`.
In an Effect HTTP handler use `yield* list()` or `yield* add({ id, body })`.
The object fields map directly to the arguments of `add_note(id uuid, body text)`.
For `add_note(draft jsonb)`, set `parameter: "draft"` to send the whole object
as one argument. Omit `input` for functions like `list_notes()`.

Each call uses the current request's forwarded OAuth token by default. Serve only behind the
trusted Apps proxy. Viewers need the `postgres` user scope and database grants.

For a single-user development server bound to loopback, use
`Lakebase.layer(url, { localProfile: "taxi-viewer" })`. An empty profile
string selects the default CLI login. This mode obtains the user's OAuth
token from `databricks auth token` and ignores incoming proxy headers.
Choose the mode at startup. Never fall back to a local profile if the proxy
token is missing. Both modes use the same [provisioned viewer roles](../../apps/taxi-workbench/DEPLOYMENT.md#provision-viewers)
and database policies.

The Data API entry point shares the workspace transport and has no PostgreSQL
driver dependency. The default schema is `public`. To select a different
schema use `Lakebase.layer(url, { schema: "notes" })`. See
[writebacks](../../docs/writebacks.md) for field mapping and retry semantics
and the [review setup guide](../../apps/starter/README.md#host-reviews-in-lakebase)
for grants and policies.

For record comments and saved filters, use [workbench-collaboration](../workbench-collaboration/).

## Connect as the app

For shared application state, install `@effect/sql-pg` and import `LakebaseSql`
from `@effective-analytics/databricks-lakebase/postgres`. Provide
`LakebaseSql.layer({ username, endpoint })` with an app workspace for automatic
credential refresh. For a static connection, supply `username`, `host` and
a redacted `password`. The pool opens lazily and rejects viewer workspaces.
[Taxi](../../apps/taxi-workbench/scripts/lakebase.ts) uses this pool for
database setup only.

Pass only the pool settings you want to change. For example, to serialize
checkouts on one connection and limit each statement to five seconds, use
`LakebaseSql.layer({ username, endpoint, pool: { maxConnections: 1, statementTimeoutMs: 5_000 } })`.

| Pool option          |   Default | Meaning                                            |
| -------------------- | --------: | -------------------------------------------------- |
| `maxConnections`     |         4 | Maximum connections per layer instance             |
| `connectTimeoutMs`   |    15,000 | Time to open a connection                          |
| `acquireTimeoutMs`   |    20,000 | Time to acquire a pooled connection                |
| `idleTimeoutMs`      |    30,000 | Time an unused connection can stay idle            |
| `connectionTtlMs`    | 2,700,000 | Connection lifetime (45 minutes)                   |
| `statementTimeoutMs` |    15,000 | PostgreSQL `statement_timeout` for each connection |

All durations use milliseconds. Supply integers from 1 through 2,147,483,647
to stay within the timer and PostgreSQL limits. Invalid settings produce a
Lakebase `ServiceUnavailable` naming the option on first use, before discovery.
The pool minimum stays at zero and TLS remains enabled.
