# SQL Warehouse Adapter for Effect

Query a Databricks SQL warehouse from Node.js 22.19+ with Effect `~4.1.4`. The adapter provides Effect's `SqlClient` for rows and `DatabricksClient` for inline JSON and Apache Arrow results.

This project is independently maintained and is not affiliated with or endorsed by Databricks, Inc.

## Install from this workspace

Run `pnpm install --frozen-lockfile` and
`pnpm --filter @dsiem/sql-warehouse pack --pack-destination /tmp` at the repository
root. In your application, run `npm install /tmp/dsiem-sql-warehouse-0.1.0.tgz effect@4.1.4`.

## A small query helper

`countRows` quotes the table identifier and decodes the warehouse count as a `bigint`. The helper only needs Effect's `SqlClient`. Supply the Databricks layer once at application startup.

```ts
import { Config, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DatabricksClient } from "@dsiem/sql-warehouse";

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

Use a table your identity can read. Use `DatabricksClient.layer` when you already have resolved configuration values. For OAuth, create one `Credentials.clientCredentials(...)` provider per identity and pass it as `accessToken`. To reuse your Effect HTTP middleware for warehouse requests, pass its client as `workspaceHttpClient`. Configure it to send each submission once. Signed storage downloads use a separate fetch client.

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
import { DatabricksClient, ResultPage } from "@dsiem/sql-warehouse";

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

Each execution of a continuation fetches the same chunk under its own deadline.
The driver carries the expected chunk index and cumulative row offset and
validates the response on every read. `ResultPage.mapRowsEffect` decodes rows
in order on the first page and every continuation. Wrap a mapped read with
`ResultPage.withRead(mapped, admit)` to apply a concurrency limit or error
translation to each fetch and its decoding.

## Arrow and Spark SQL

- Use `sql.arrow(statement)` for a table or `sql.arrowBatches(statement)` for record batches. The adapter buffers one result chunk at a time when streaming. Each element of `sql.arrowIpcStreams(statement, { maxBytes })` is an independent IPC stream. Wrap downstream processing in `sql.withQueryTimeout` to include it in the deadline.
- Bind values with template substitutions. For an explicit type, use `sql.param("DATE", "2026-11-19")`, including inside `sql.in([...])`.
- Execute independent statements. Sessions, reserved connections, and transactions are unsupported. For bulk updates, `sql.updateValues` is unsupported. Write Spark SQL such as `UPDATE orders SET status = ${status} WHERE id = ${id}` inside the SQL template. Use `onDialectOrElse` to select Spark's fallback branch.
- A lost submission response can leave a write committed. Check the warehouse outcome before resubmitting. Ambiguous timeouts are non-retryable `SqlError`s. `error.reason.operation` identifies the phase, `error.reason.cause.reason` holds `"StatementTimeoutError"`, and `error.reason.cause.statementId` holds the ID when available.
