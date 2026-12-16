# Query a Databricks SQL warehouse with Effect

Use Effect's `SqlClient` for ordinary queries. Reach for `DatabricksClient`
when you need to page through JSON or read Apache Arrow results. The adapter
runs on Node.js 22.19+ with Effect `~4.2.0`.

## Install from this workspace

From the repository root, build and pack the adapter and its local dependencies.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/databricks-sql... run build
for pkg in databricks-workspace databricks-sql; do
  pnpm --filter "@effective-analytics/$pkg" pack --ignore-scripts --out "$PWD/$pkg.tgz"
done
```

Copy both archives into your application and run
`npm install ./databricks-workspace.tgz ./databricks-sql.tgz effect@4.2.1`.

## Run a warehouse query as the viewer or app

Run the same Effect SQL program as a Databricks Apps viewer or as an app service
principal. Choose the identity where the request enters the server. The report
only needs `SqlClient`.

```ts
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { warehouseSession } from "@effective-analytics/databricks-sql/warehouse";
import type { ProxyHeaders } from "@effective-analytics/databricks-workspace";

const session = warehouseSession({ host, warehouseId });
const report = SqlClient.use((sql) => sql`SELECT current_user() AS viewer`);

const onRequest = (headers: ProxyHeaders) =>
  report.pipe(Effect.provide(session.asUser(headers)));

const scheduled = report.pipe(
  Effect.provide(
    session.asApp({ clientId, clientSecret: Redacted.make(secret) }),
  ),
);
```

Create `session` once with the workspace hostname and SQL warehouse ID from server
configuration. Pass the Node request's `headers` to `onRequest`. See the
[Coffee Shop report](../../apps/coffee-shop/src/report.ts) for an example
that plans and runs a typed query in one request.

See [workspace identity](../databricks-workspace/) for proxy trust, scopes and token refresh.

Both layers provide `Workspace`, `DatabricksClient` and `SqlClient`. For a server
without SQL, use `workspace(host)` from `@effective-analytics/databricks-workspace` with the same `asUser` and `asApp` methods.

The lower-level `warehouse({ warehouseId }).pipe(Layer.provide(identity))`
also exposes the workspace alongside the SQL client. If a custom service
returns a client for later use, keep its workspace in scope with
`Layer.provideMerge`. App-owned pages require the original app workspace at
execution. [Coffee Shop](../../apps/coffee-shop/src/report.ts) builds that
context once and provides it for both preparation and execution.

### Handle a viewer denial

Use `isViewerDenial(error)` from `@effective-analytics/databricks-sql/warehouse`
only for a read you ran as the viewer. It recognizes missing proxy delegation,
HTTP 401 and 403 from the statement API (including polls and chunk metadata),
and warehouse authentication and permission errors. The application chooses
the response. For example, Starter returns 403 for a viewer denial and 502
for other report failures.

Credential acquisition failures, signed storage download failures, timeouts
and outages return false. A statement error alone cannot identify who ran it,
so check the mode before classifying a read in an app that supports both
identities. Never retry a denied viewer read with app credentials.

## Count rows in a table

Set `DATABRICKS_HOST` to your HTTPS workspace URL, `DATABRICKS_WAREHOUSE_ID`
to the warehouse ID, and `DATABRICKS_TOKEN` to a server-side token. Choose
a table your identity can read. This example prints its row count as a
`bigint`, so even large counts keep their precision.

```ts
import { Config, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DatabricksClient } from "@effective-analytics/databricks-sql";

const countRows = SqlSchema.findOne({
  Request: Schema.String,
  Result: Schema.Struct({ total: Schema.BigIntFromString }),
  execute: (table) =>
    SqlClient.use((sql) => sql`SELECT COUNT(*) AS total FROM ${sql(table)}`),
});

const Warehouse = DatabricksClient.layerConfig({
  host: Config.String("DATABRICKS_HOST"),
  warehouseId: Config.String("DATABRICKS_WAREHOUSE_ID"),
  accessToken: Config.Redacted("DATABRICKS_TOKEN").pipe(
    Config.map(Effect.succeed),
  ),
});

const { total } = await Effect.runPromise(
  countRows("samples.nyctaxi.trips").pipe(Effect.provide(Warehouse)),
);
console.log(total);
```

The helper quotes the table name with `sql(table)`. Bind ordinary values
directly in the SQL template. For an explicit type, use
`sql.param("DATE", "2026-11-19")`, including inside `sql.in([...])`.

In a server, provide the warehouse layer once at startup. Use
`DatabricksClient.layer` for resolved settings. For OAuth, create one
`clientCredentials(...)` provider per identity from
`@effective-analytics/databricks-workspace/oauth` and pass it as `accessToken`.
To reuse Effect HTTP middleware, pass `workspaceHttpClient` and configure
it to send each submission once. Signed storage downloads use a separate
fetch client.

## Choose a result format

Ordinary `SqlClient` statements request `INLINE` with `JSON_ARRAY`. Databricks
returns each cell as a string or `null`, including numeric and boolean columns.
Decode values at the query boundary when the application needs another type.

| Call                                              | Result                                                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| `yield* statement` or `yield* statement.raw`      | Array of rows keyed by column name.                                           |
| `statement.stream` or `sql.jsonStream(statement)` | The same rows streamed as workspace chunks arrive.                            |
| `yield* statement.values`                         | Arrays of cells in SQL select-list order. Duplicate column names are allowed. |
| `yield* sql.arrow(statement)`                     | Typed Arrow table downloaded using external links.                            |
| `sql.arrowChunks(statement)`                      | Stream of Arrow tables, one per warehouse result chunk.                       |
| `sql.arrowBatches(statement)`                     | Stream of typed Arrow record batches downloaded using external links.         |

Inline JSON suits small, predictable results. Databricks aborts a statement if its
inline result exceeds 25 MiB. A SQL row limit bounds the count, while row width
determines how many bytes the result uses. Use unique column names or aliases
for named rows. For larger results, select an Arrow method on the same client.
[Databricks Statement Execution API](https://docs.databricks.com/api/statement-execution/v1/execute-statement)

## Read inline JSON pages

Use `sql.jsonPage(statement, { rowLimit })` to submit a bounded query once. Each
page contains named `rows`, a `truncated` flag for the whole result, and a
replayable `next` Effect. A terminal page has `next: null`, including when the
row limit excluded more matches.

```ts
import { Effect, Schema } from "effect";
import {
  DatabricksClient,
  ResultPage,
} from "@effective-analytics/databricks-sql";

const IdRow = Schema.Struct({ id: Schema.String });
const consumePages = Effect.gen(function* () {
  const sql = yield* DatabricksClient.DatabricksClient;
  const first = sql.jsonPage(sql`SELECT id FROM trips ORDER BY id`, {
    rowLimit: 10_000,
  });
  let page = yield* ResultPage.mapRowsEffect(
    first,
    Schema.decodeUnknownEffect(IdRow),
  );
  while (true) {
    yield* Effect.log(page.rows.map((row) => row.id));
    if (page.next === null) break;
    page = yield* page.next;
  }
});
```

Run `consumePages.pipe(Effect.provide(Warehouse))` with `Effect.runPromise`
using the layer above and a table with a string `id`. Each execution of
`page.next` fetches the same chunk under a fresh deadline.
`ResultPage.mapRowsEffect` decodes every page in order. To limit concurrency
or translate errors on each read, wrap the mapped result with
`ResultPage.withRead(mapped, admit)`.

## Stream Arrow results

Use `sql.arrow` if the whole table fits in memory. When streaming, the
adapter buffers one warehouse chunk at a time. For encoded data, each element
of `sql.arrowIpcStreams(statement, { maxBytes })` is an independent IPC stream.
Wrap downstream processing in `sql.withQueryTimeout` to include it in the deadline.

## Trace a report to its statements

Wrap the whole read, including planning, in `observeRead` from
`@effective-analytics/databricks-sql/warehouse`. Use a fixed report name and a
server-generated UUID. You can return that UUID to the caller in a response
header. The `requestId` field is required. If its value is malformed, the
helper substitutes a fresh UUID per execution.

```ts
const requestId = crypto.randomUUID();
const observed = observeRead(read, { report: "orders", requestId });
```

Each submission in that scope carries the same [Databricks query tag](https://docs.databricks.com/aws/en/sql/user/queries/query-tags),
`ea_request_id`. SQL text and parameter bindings stay unchanged. Unobserved
queries omit the tag. The report log records the request UUID, outcome,
duration, number of received handles and their UUIDs. Non-UUID handles still
count but are omitted from the list.

If a submission reply is lost, use the logged UUID to find the report's
statements in Query History, even when statement text is masked.

```sql
SELECT statement_id, execution_status
FROM system.query.history
WHERE query_tags['ea_request_id'] = :requestId
```

One report can submit multiple statements. History can take time to update.
A missing handle does not prove that the warehouse skipped execution.
Observation never resubmits a statement.

For a custom collector, provide `DatabricksClient.StatementObserver` around a read to collect
statement IDs for Query History. The callback runs synchronously once per
received statement handle, including catalog queries. Polls and result
chunks do not count as new statements. Keep the callback short and avoid
throwing. Allocate a fresh collection per request.

```ts
const ids: string[] = [];
const rows =
  yield *
  read.pipe(
    Effect.provideService(DatabricksClient.StatementObserver, (id) =>
      ids.push(id),
    ),
  );
```

## Write data and handle timeouts

Each statement runs independently. The adapter has no sessions, reserved
connections, or transactions. Write Spark SQL directly for updates, such as
`UPDATE orders SET status = ${status} WHERE id = ${id}` inside a tagged SQL
template. The adapter does not implement `sql.updateValues`.

If you lose the submission response, check the warehouse before retrying.
A write may have committed. The adapter reports an ambiguous timeout as a
non-retryable `SqlError`. Inspect `error.reason.operation` for the phase.
On `error.reason.cause`, look for `reason: "StatementTimeoutError"` and a
`statementId` when available.

Effective Analytics is independently maintained and is not affiliated with or endorsed by Databricks, Inc.

## Verify two users

From the repository root, build the dependencies and run the local tests.

```sh
pnpm --filter @effective-analytics/databricks-sql... run build
pnpm --filter @effective-analytics/databricks-sql test
```

The [permission test](test/permissions.test.ts) simulates the Databricks HTTP
endpoint. PostgreSQL in PGlite enforces the grants and row policy. Alice sees
pens and can read payroll. Bob sees paper and receives an authorization error
on the same payroll query.

For a read-only check on a real warehouse, set `DATABRICKS_HOST`,
`DATABRICKS_WAREHOUSE_ID` and `DATABRICKS_SQL_TEST_TABLE` (catalog.schema.table).
Supply `DATABRICKS_SQL_READER_TOKEN` and `DATABRICKS_SQL_RESTRICTED_TOKEN` through your
secret manager. Both users must be able to query the warehouse. Give both
access to the catalog and schema and grant only the reader SELECT on the table.

```sh
pnpm --filter @effective-analytics/databricks-sql run smoke:permissions
```

The check compares `current_user()` for two concurrent sessions, then requires
one successful read and one authorization denial. It supplies the two tokens
directly to the layer, so verifying proxy forwarding and consent still requires
opening the deployed app as each viewer.
