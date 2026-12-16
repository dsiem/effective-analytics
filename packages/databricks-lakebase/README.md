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

### Run an application operation as one actor

Declare the PostgreSQL functions in trusted repository code. Expose only the
bound methods to handlers. Resolve identity through the application's actor
directory before calling `withActor`. The app checks whether the actor is
active and belongs to the workspace. Never take that identity, a schema or
a function name from request data.

```ts
import {
  actorMethod,
  withActor,
  type LakebaseActor,
} from "@effective-analytics/databricks-lakebase/postgres";

const listNotes = actorMethod("notes", "list_for_record");

export const notesFor = (actor: LakebaseActor, recordId: string) =>
  withActor(actor, listNotes(recordId));
```

Methods call a schema-qualified function and return its rows. Compose several
calls with `Effect.gen` inside one `withActor`. The scoped `ActorTransaction`
requirement gives methods access to that transaction only. Each argument
is a bound string, number, boolean or null. Use simple ASCII SQL identifiers
(up to 63 characters, no `pg_` schemas). Grant the runtime role access only
to trusted functions that respect the actor settings. Keep the low-level
`LakebaseSql.use` client out of request handlers.

To validate the result, declare a row decoder and the expected number of rows.
The two-argument form above still returns the raw rows.

```ts
import { Schema } from "effect";

const findNote = actorMethod("notes", "find_by_id", {
  output: Schema.Struct({ id: Schema.FiniteFromString, body: Schema.String }),
  cardinality: "optional",
});

export const noteFor = (actor: LakebaseActor, id: string) =>
  withActor(actor, findNote(id));
```

| Cardinality | Result for row type `A` | Allowed row count          |
| ----------- | ----------------------- | -------------------------- |
| `one`       | `A`                     | Exactly one                |
| `optional`  | `Option.Option<A>`      | Zero or one                |
| `many`      | `readonly A[]`          | Any number, in query order |

The decoder runs inside the transaction. An unexpected count fails with
`ActorMethodResultError` reason `UnexpectedRowCount`. A row that fails decoding
gives `InvalidRow`. Neither includes row data. Let the failure propagate to
roll back writes. The application decides what an empty result means.

To validate arguments too, add an `input` tuple. The caller passes the
application values in tuple order. Each element must encode to a bound SQL
scalar without requiring additional services.

```ts
const saveNote = actorMethod("notes", "save", {
  input: Schema.Tuple([
    Schema.String.check(Schema.isUUID()),
    Schema.fromJsonString(Schema.Struct({ body: Schema.NonEmptyString })),
  ]),
  output: Schema.Struct({ id: Schema.String }),
  cardinality: "one",
});

export const writeNote = (actor: LakebaseActor, id: string, body: string) =>
  withActor(actor, saveNote(id, { body }));
```

Encoding runs inside the active actor transaction before the function call.
Missing or extra arguments, unknown object fields and schema violations fail
with `ActorMethodInputError`. The error omits argument values and schema
diagnostics. Let it propagate to roll back earlier writes. Use the input
schema to enforce application constraints such as PostgreSQL integer ranges.

The app pool begins a transaction and binds `ea.workspace_id` and `ea.actor_id`
with parameterized, transaction-local `set_config` calls before running the
operation. Both IDs are case-sensitive strings of 1–128 ASCII letters, digits,
dots, underscores, colons or hyphens, beginning with a letter or digit.
Policies should compare **both** IDs and deny access when either is missing.
For example, use the following predicate for reads and writes where both
columns are text.

```sql
workspace_id = nullif(current_setting('ea.workspace_id', true), '')
AND actor_id = nullif(current_setting('ea.actor_id', true), '')
```

The missing setting and the empty value PostgreSQL can leave after a local
setting resets both become SQL NULL. Never set either ID at session scope.

- `ActorTransactionError.reason` is `InvalidIdentity` for missing or malformed
  IDs, `NestedTransaction` for any nested binding (including an existing
  transaction on the same client), `OutsideTransaction` for a missing or
  mismatched scope, or `InvalidMethod` for an invalid function or argument.
- Driver errors, including reuse of an already ended transaction, remain
  `SqlError`. App workspace and credential errors retain `PermissionDenied`
  or `ServiceUnavailable`. Domain failures, defects and interrupts propagate.
- Success commits. A failed or interrupted body rolls back before release.
  The native driver retires a connection with outstanding work or an open
  transaction on release. A failed rollback is a defect. Retry the whole
  `withActor` effect only when replay is safe. Each attempt binds both IDs
  again. A lost commit response can leave the outcome unknown.

### Retry a replay-safe actor transaction

`withActor` makes one attempt. Use `withActorRetry` only when repeating the
whole operation is safe. Keep all writes in the transaction and recheck
authorization on each attempt. Keep external effects such as sending a
notification outside the operation.

```ts
import { withActorRetry } from "@effective-analytics/databricks-lakebase/postgres";

export const retryNotesFor = (actor: LakebaseActor, recordId: string) =>
  withActorRetry(actor, listNotes(recordId));
```

The first attempt runs immediately. The helper waits 10 ms before the first
retry and 20 ms before the second, for at most three attempts. Each attempt
starts a fresh transaction with the original workspace and actor. The
connection is released before each wait, and the wait can be interrupted.

Only a single typed SQL serialization failure (`40001`) or deadlock
(`40P01`) triggers replay. The last failure propagates when the budget is
exhausted. Connection failures, timeouts, credential failures, domain errors,
defects, interruptions and compound causes never trigger a retry. If the
commit outcome is unknown, reconcile it using an application receipt before
issuing another write.

## Test PostgreSQL policies locally

Import `@effective-analytics/databricks-lakebase/testing` only in Node tests.
Run as a non-root user on macOS or Linux with PostgreSQL 16 or newer
(`initdb`, `pg_ctl` and the server) on `PATH`. Install the native driver
peer for the example below. No workspace credentials are needed.

```ts
import assert from "node:assert/strict";
import * as PgClient from "@effect/sql-pg/PgClient";
import { Effect } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import {
  assertRuntimeRole,
  assertSqlDenied,
  createTestRoles,
  withPostgres,
  withTestActor,
} from "@effective-analytics/databricks-lakebase/testing";

await withPostgres((config) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const admin = yield* PgClient.makeClient(config);
      const names = { owner: "migrator", runtime: "reader" };
      const roles = yield* createTestRoles(admin, names);
      const owner = yield* PgClient.makeClient({ ...config, ...roles.owner });
      yield* migrate(owner); // Your schema, fixtures, grants and policies
      const sql = yield* PgClient.makeClient({ ...config, ...roles.runtime });
      yield* assertRuntimeRole(sql, {
        ...names,
        schema: "records",
        tables: ["notes"],
        views: ["filtered"],
      });
      const read = sql`SELECT body FROM records.filtered`;
      assert.deepEqual(yield* read, []);
      const alice = { workspaceId: "one", actorId: "alice" };
      assert.deepEqual(yield* withTestActor(sql, alice, read), [{ body: "A" }]);
      yield* assertSqlDenied(
        sql`ALTER TABLE records.notes DISABLE ROW LEVEL SECURITY`,
      );
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
  ),
);
```

The callback owns a disposable cluster with SCRAM authentication on a
private Unix socket. Close clients inside the callback. Pass `{ tls: true }`
as the second argument for loopback TCP with a temporary certificate.
This requires an SSL-enabled server and OpenSSL 3. The configuration
includes the CA for the driver and a `caFile` for Node child processes.

Use simple lowercase role names. Only the migration login receives database
CREATE. The runtime check verifies the login, role flags, owner membership,
CREATE privileges, table ownership, active row security and invoker views.
Applications still need positive and negative checks for their own policies.
Use `withTestActor` on the same SQL client as the operation to probe empty
or unknown IDs. It rejects nested transactions. Keep `withActor` in the
application. Wrap the entire failing transaction in `assertSqlDenied` to
require SQLSTATE 42501. A filtered read can succeed with zero rows.
