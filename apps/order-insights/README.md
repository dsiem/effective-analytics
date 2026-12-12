# Order Insights

A server-rendered Databricks App with a typed report, shareable filters and a DuckDB demo. Use Node.js 22.23.5 and pnpm 11.29.0.

## Run locally

In a standalone project created with `pnpm run create-app ../my-report`, run the following inside the new directory. Commit the generated lockfile and both archives under `vendor/` with your app.

```sh
pnpm install
pnpm dev
```

In the Effective Analytics repository, run `pnpm install --frozen-lockfile` and `pnpm starter` at the root instead. Both commands for starting the demo force DuckDB mode.

Open [Order Insights](http://127.0.0.1:3080/). Click **Open** in the table to go from **71** orders to **18**. Two are urgent. The URL holds the selected dates and status. **All statuses** keeps the dates and **Reset** restores all defaults.

## Make it an urgent orders report

Use your standalone project for this exercise. The repository browser tests expect the original example.

In [src/report.ts](src/report.ts), add this line before `const counts` and replace the first argument of `Q.groupCount` with `urgent`.

```ts
const urgent = Q.where(selected, (order) =>
  Q.eq(order.o_orderpriority, "1-URGENT"),
);
```

Rename the heading in [src/page.ts](src/page.ts) to **Urgent orders**. Refresh the Open link to see **2** orders. Reset to see **9**. Update the two totals in [test/report.test.ts](test/report.test.ts) from `18n` to `2n` and `71n` to `9n`, then run `pnpm run stage`. This checks the DuckDB totals and boots your live bundle against a simulated warehouse. The simulator checks the SQL request and returns fixed rows. DuckDB evaluates the new predicate locally.

To compare both engines, set `SPARK_TEST_PYTHON` to an absolute Python executable with PySpark 4 and configure Java for Spark. Run `pnpm run stage` again. The test replays the bundled app’s SELECTs on the same fixtures in local Spark. It compares every group with DuckDB for the default range and a single day with an order. An undated order must stay out of both results. No workspace credentials are needed.

## Bring your own data

| Change                          | Edit                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Columns, filters and grouping   | [report.ts](src/report.ts) declares the logical relation and derives the row type. Match the physical types and nullability.                                      |
| Local data                      | [demo.ts](src/demo.ts) binds that relation to synthetic rows with `Provider.bind`. Include empty and boundary cases in the tests.                                 |
| Warehouse table                 | [live.ts](src/live.ts) binds the relation with `Provider.table`. Set the catalog, schema and table there. The source label follows the binding.                   |
| Cost and freshness              | [service.ts](src/service.ts) shares prepared reads and projects the selected status.                                                                              |
| Display and validation feedback | [page.ts](src/page.ts) renders the form and totals. [style.css](src/style.css) controls layout. Escape any new text from your data before inserting it into HTML. |
| HTTP behavior                   | [server.ts](src/server.ts) validates requests and interrupts abandoned work. `GET /healthz` checks the process without accessing data.                            |

### Decide where a filter belongs

`Range` comes from `Q.Input<typeof report>`. Each distinct range is a new SQL request. `Filters` adds a status for display. Switching status reuses the groups in that range. The 64-group check runs first, so even one matching status cannot rescue a range with 65 groups.

Suppose the report needs a shipping priority that the result does not group by. Add `o_shippriority: Scalar.nullable(Scalar.int4)` to `Orders` and an integer to each fixture. Filter before grouping and pass `shipped` to `Q.groupCount`.

```ts
const shipped = Q.where(selected, (order) =>
  Q.eq(order.o_shippriority, Q.param("shipping", Scalar.int4)),
);
```

The input type now requires `shipping`. Add it to the defaults, form and decoder. Use a validated integer. In the status links in `page.ts`, pass `{ ...filters, status, shipping: String(filters.shipping) }` to `URLSearchParams`. In `service.ts`, pass `read({ from, to, shipping })`. That argument is both the cache key and the SQL input. Change the shipping value in the [staging test](test/stage.test.mjs) and expect one additional SELECT. Update the simulated columns and `expectedTable` there when changing data sources.

## Read from Databricks

Grant your local identity **CAN USE** on a warehouse and read access to `samples.tpch.orders`. Set `DATABRICKS_HOST` and `DATABRICKS_WAREHOUSE_ID` in the server environment. Supply `DATABRICKS_TOKEN` or both `DATABRICKS_CLIENT_ID` and `DATABRICKS_CLIENT_SECRET` through your secret manager. A local token takes precedence outside Databricks Apps.

Stop the demo and run `pnpm live` in the app directory or `pnpm starter:live` from the repository root. Opening the live landing page and resetting the form cost zero statements. Applying filters or following a saved filter URL can start compute. The header should show **Databricks SQL · samples.tpch.orders**. Missing configuration fails startup. A failed read keeps the filters. Retry temporary failures. For an access error, check the server identity and grants. For a report mismatch, compare the declared columns with the table. The server logs the error category.

### Statement budget

Each process validates settings at startup and prepares on the first valid report request. SQL filters by inclusive date range and groups by priority and status. The server can then select a status from a small set of counts. This works because every viewer may see all those groups.

| Request                                              |                 SQL submissions |
| ---------------------------------------------------- | ------------------------------: |
| Startup, landing page, health check, invalid filters |                               0 |
| First range or expired plan                          | 2 (one DESCRIBE and one SELECT) |
| New range or expired result with a warm plan         |                               1 |
| Change only status while the range is cached         |                               0 |

Concurrent readers share pending work. The last disconnect interrupts it. Cancellation of a running statement is best effort once the warehouse has returned its ID. Plans last five minutes and own up to 64 results for one minute each. Failures are immediately retryable. Each process admits four simultaneous operations, with a 60-second statement timeout and a 90-second overall read timeout.

The default window covers 1995. Set `bounds` and `defaults` in [report.ts](src/report.ts) to suit your table. Requests outside 1992–1998 or longer than 366 days fail before preparation. These bounds help when the table supports date pruning. They cannot guarantee a byte budget.

The sample expects 15 groups. SQL requests at most 65 so the server can reject more than 64 without displaying a partial total. The client also rejects truncated results and requests a 256 KiB result limit. These limits bound output. Measure scanned bytes and execution time in query history before choosing defaults for a different dataset.

## Deploy as a Databricks App

1. Run `pnpm run stage` in your standalone project or `pnpm starter:stage` at the repository root. It type-checks, tests and bundles the live entry point into the app's `dist/app` directory, then tests that directory in isolation on loopback. Wait for the tests to pass before uploading. The bundle excludes DuckDB, fixtures and local credentials.
2. Create a separate Databricks App. [Add a SQL warehouse resource](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/resources) named `warehouse` with **CAN USE**. Grant the app service principal access to the catalog, schema and table.
3. Upload only the contents of the app's `dist/app` directory to a dedicated workspace directory. Deploy that directory as the source. Its [app.yaml](app.yaml) binds the resource to `DATABRICKS_WAREHOUSE_ID`. Databricks supplies [the port, workspace and managed OAuth credentials](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/system-env).
4. Open the hosted report. For the unmodified example, compare the **Open** total after **Reset**, **Apply filters** and **Open** with this query under equivalent permissions.

```sql
SELECT count(*) FROM samples.tpch.orders
WHERE o_orderdate BETWEEN DATE '1995-01-01' AND DATE '1995-12-31'
  AND o_orderstatus = 'O'
```

### Verify the hosted app

Before sharing, test with a single app process on a cold cache. In warehouse query history, isolate the app identity and the time of your test. Opening the landing page should submit nothing. Apply the default range once and look for the schema check and one grouped SELECT. Within a minute, switch to **Open** and back to **All statuses**. Expect no new statements. Set both dates to January 15, 1995 and apply again. Expect one new SELECT.

Record the bytes scanned and execution time for both SELECTs. Check whether a cached warehouse result influenced the comparison. If a day reads as much as a year, inspect the table layout and filter plan before relying on the date cap. Repeat with representative data and a budget appropriate to your app.

**Check access before sharing.** Every viewer reads under the app identity and can receive cached aggregates. Keep authorization predicates in SQL. If viewers need different permissions, use [user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth) and isolate clients, plans and results by authorization context or remove shared caching.
