# Query a Databricks SQL warehouse with Effect

Use Effect's `SqlClient` for ordinary queries. Reach for `DatabricksClient`
when you need to page through JSON or read Apache Arrow results. The adapter
runs on Node.js 22.19+ with Effect `~4.2.0`.

## Install from this workspace

From the repository root, pack the adapter.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/sql-warehouse pack --out "$PWD/sql-warehouse.tgz"
```

Copy the archive into your application and run
`npm install ./sql-warehouse.tgz effect@4.2.1`.

## Connect from a Databricks App

Create the client once on the server. `fromEnv` reads the active Effect
`ConfigProvider`, validates the workspace and defers authentication until
the first request. The client shares OAuth refreshes.

```ts
import { Effect } from "effect";
import { DatabricksClient } from "@effective-analytics/sql-warehouse";

const sql = await Effect.runPromise(DatabricksClient.fromEnv());
const rows = await Effect.runPromise(sql`SELECT 1 AS ready`);
```

Set `DATABRICKS_HOST` to a hostname or HTTPS workspace origin and
`DATABRICKS_WAREHOUSE_ID` to your SQL warehouse ID. With
`DATABRICKS_APP_NAME` set, the client uses `DATABRICKS_CLIENT_ID` and
`DATABRICKS_CLIENT_SECRET` even if a token is present. This also enables the managed
Arrow storage proxy. Downloads omit workspace credentials. Locally,
`DATABRICKS_TOKEN` takes precedence over client credentials. See the
[starter resource binding](../../apps/order-insights/app.yaml).

Pass `{ queryTimeout: "60 seconds", byteLimit: 262144 }` to `fromEnv`
to bound short reports. Use `make` or `layer` for custom token providers
and the full set of client options.

## Count rows in a table

Set `DATABRICKS_HOST` to your HTTPS workspace URL, `DATABRICKS_WAREHOUSE_ID`
to the warehouse ID, and `DATABRICKS_TOKEN` to a server-side token. Choose
a table your identity can read. This example prints its row count as a
`bigint`, so even large counts keep their precision.

```ts
import { Config, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DatabricksClient } from "@effective-analytics/sql-warehouse";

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
`Credentials.clientCredentials(...)` provider per identity and pass it as
`accessToken`. To reuse Effect HTTP middleware, pass `workspaceHttpClient`
and configure it to send each submission once. Signed storage downloads
use a separate fetch client.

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
} from "@effective-analytics/sql-warehouse";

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

This project is independently maintained and is not affiliated with or endorsed by Databricks, Inc.
