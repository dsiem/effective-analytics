# Coffee Shop

Explore one week of sales. Each transaction is a single drink, with its price in euro cents.

## Run the demo

From the repository root, use the workspace versions of Node.js and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/coffee-shop... run build
cd apps/coffee-shop
pnpm start
```

Open [Coffee Shop](http://127.0.0.1:3080/). Monday has 23 orders worth €93.
Select **Latte** to see the eight transactions that made up €36 of that total.
Switch to **Sun** to see Sunday’s lattes. **Show all** brings back every drink.

## How it works

1. [The query](src/report.ts) defines a sale and filters sales by day. DuckDB prepares the full week once. Databricks receives only the requested day’s sample rows.
2. [The server](src/main.ts) validates the day with `Q.inputSchema` and calls `read.all({ day })`. The [viewer test](test/authorization.test.ts) serves that read through Effect HTTP for two concurrent viewers.
3. [The page](src/page.ts) calculates daily totals from those rows. The selected drink narrows the transaction list while the chart keeps all drinks visible.

Try changing the price of a latte in `menu`. Run `pnpm dev` from this directory to rebuild and start the app. Run `pnpm test` to check the report.

## Use Databricks SQL

Give your identity **CAN USE** on a SQL warehouse. Set `DATABRICKS_HOST` and
`DATABRICKS_WAREHOUSE_ID` in the server environment. Supply either
`DATABRICKS_TOKEN` or both `DATABRICKS_CLIENT_ID` and `DATABRICKS_CLIENT_SECRET`
through your secret manager. A token takes precedence.

Stop the local server and run this command from `apps/coffee-shop`.

```sh
COFFEE_SOURCE=databricks pnpm start
```

The warehouse runs one statement over the selected day’s synthetic sales.
No catalog tables are required. Shared app mode caches successful reads by
day for 60 seconds, with room for all seven days. Simultaneous requests for
the same day share one submission. Changing drinks reuses the day’s rows.
Failed reads can retry immediately.

## Run as the viewer

Set `COFFEE_SOURCE` to `databricks-user` in [app.yaml](app.yaml) before staging.
Enable [Databricks user authorization](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
with the `sql` scope. Grant each reader **CAN USE** on the warehouse.
Only expose the server through the trusted Databricks Apps proxy. Each request
plans and runs the query with the forwarded user token. Viewer mode bypasses
the shared cache. Missing credentials
or denied access return HTTP 403. See the [permission tests](../../packages/databricks-sql/#verify-two-users).

## Deploy as a separate Databricks App

1. After the workspace build, run `pnpm run stage` in `apps/coffee-shop`. The [staging script](stage.mjs) packs the workspace libraries and writes the app to `dist/app`.
2. Create a Databricks App with a SQL warehouse resource named `warehouse`. Grant **CAN USE** on that warehouse.
3. Upload the contents of `dist/app` to a dedicated workspace directory. Deploy that directory as the app source using the included [app.yaml](app.yaml). The app reads the managed OAuth credentials and `DATABRICKS_APP_PORT` from its environment.
