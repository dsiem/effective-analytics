# Effective Analytics

**Build the app behind the dashboard.** Write a typed query in TypeScript, turn it into a live report, and let people follow a surprising number all the way down to the rows behind it.

Effective Analytics is a collection of [Effect](https://effect.website/) packages for database and analytics apps. Start with one interactive table or a single query. When you need a whole workbench, the same packages handle shared filters, saved filters, warehouse reads and conversations with Genie.

[Try the examples in your browser](https://dsiem.github.io/effective-analytics/) · [Choose a package](#libraries) · [Adapt the workbench](docs/integration.md)

## Create your own dashboard

From this checkout with Node 22.23.5 and pnpm 11.29.0, create a standalone app.

```sh
pnpm install --frozen-lockfile
pnpm ea create ../studio-orders
cd ../studio-orders
pnpm install
pnpm dev
```

Open the URL Vite prints (usually http://127.0.0.1:3080) and select **Cove** to explore
36 dispatches. Open **Table** and reload `/rows?group=Cove`. The selection
travels with the link. [Connect a chart to a filter or destination](apps/starter/README.md#connect-charts-filters-and-links)
with an Effect UI message or a typed route.

The app runs on synthetic data in DuckDB. To start from a
Unity Catalog table, use `pnpm ea create ../orders --table main.sales.orders`
from this checkout.

For [forms and writebacks](apps/starter/README.md#forms-and-writebacks),
run `pnpm ea create ../approvals --workflow`. Submit requests, review them
and follow links back to the rows. Use SQLite locally or [the Lakebase Data API with row security](apps/starter/README.md#host-reviews-in-lakebase) in a table-backed app.

[Inspect a table and deploy your app](docs/start.md) · [Agent skill](.agents/skills/effective-analytics/SKILL.md) · [Starter source](apps/starter/)

## Explore Coffee Shop

Where did Monday’s **€36 in latte sales** come from? Select **Latte** to see all eight €4.50 transactions. Switch days to compare sales across the week.

[![Coffee Shop shows daily totals, revenue by drink and the transactions behind each bar](.github/assets/coffee-shop.png)](https://dsiem.github.io/effective-analytics/coffee/)

[Try Coffee Shop in your browser](https://dsiem.github.io/effective-analytics/coffee/) · [Run Coffee Shop locally](apps/coffee-shop/#run-the-demo) · [Read the query](apps/coffee-shop/src/report.ts) · [Run it on Databricks SQL](apps/coffee-shop/#use-databricks-sql)

## Two charts, one query

Your dashboard needs sales by shop **and** sales by channel. Group by both columns and you get every shop–channel pair. With [`Q.breakdowns`](https://dsiem.github.io/effective-analytics/query/#breakdowns), you get two independent sets of totals in a single SQL statement. Flip the switch in the playground and watch the charts, TypeScript and SQL change together.

[![The query playground shows a single Q.breakdowns query, its result rows and two charts for orders by channel and shop](.github/assets/query-breakdowns.png)](https://dsiem.github.io/effective-analytics/query/#breakdowns)

The [query playground](https://dsiem.github.io/effective-analytics/query/) runs PostgreSQL right in your tab. Start with a typed query or jump straight to a problem.

- [Why did the wrong person win?](https://dsiem.github.io/effective-analytics/query/#tenant) Fix a leaderboard that counts another tenant’s orders.
- [Can I test this report without a warehouse?](https://dsiem.github.io/effective-analytics/query/#source) Swap sample rows for a real table and keep the query intact.
- [What happens when someone changes a filter?](https://dsiem.github.io/effective-analytics/query/#prepare) Prepare a read once and run it with fresh inputs.

## Libraries

| Package                                                                             | Use it to                                                     |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [`@effective-analytics/query`](packages/query/)                                     | Run typed queries and metric views, or serve them over HTTP.  |
| [`@effective-analytics/databricks-workspace`](packages/databricks-workspace/)       | Authenticate as the app or viewer.                            |
| [`@effective-analytics/databricks-jobs`](packages/databricks-jobs/)                 | Submit jobs and monitor Databricks runs.                      |
| [`@effective-analytics/databricks-lakebase`](packages/databricks-lakebase/)         | Call the viewer Data API or connect to PostgreSQL as the app. |
| [`@effective-analytics/databricks-sql`](packages/databricks-sql/)                   | Stream Databricks results with Effect SQL.                    |
| [`@effective-analytics/databricks-genie`](packages/databricks-genie/)               | Add Genie conversations to a report.                          |
| [`@effective-analytics/table`](packages/table/)                                     | Filter, sort, and explore data in an Effect UI table.         |
| [`@effective-analytics/ui-controls`](packages/ui-controls/)                         | Add calendars, form controls, and icons to an Effect UI view. |
| [`@effective-analytics/workbench-core`](packages/workbench-core/)                   | Reuse filters and run local SQL analyses.                     |
| [`@effective-analytics/workbench-collaboration`](packages/workbench-collaboration/) | Store record comments and saved filters in Lakebase.          |
| [`@effective-analytics/workbench-ui`](packages/workbench-ui/)                       | Build reports, record browsers and workspaces in Effect UI.   |

## Build a reporting workbench

A spike in revenue is interesting. The next question is usually “Which transactions caused it?” In the [NYC Taxi Workbench](https://dsiem.github.io/effective-analytics/taxi/), narrow the date range on **Overview** and open **Records**. Your filters go with you. `workbench-core` shares them across queries and `workbench-ui` supplies both views.

[![Daily fare revenue, hourly pickup counts and the busiest pickup ZIP codes in NYC Taxi Workbench](.github/assets/taxi-overview.png)](https://dsiem.github.io/effective-analytics/taxi/)

The read-only demo runs in your browser with synthetic data. Deploy the app to Databricks to query live data, ask Genie questions about the current view, share filters and findings in Lakebase and run longer analyses with Jobs. [Review viewer access](docs/integration.md#decide-who-can-see-the-data) before sharing private data.

[Open the workbench](https://dsiem.github.io/effective-analytics/taxi/) · [Source](apps/taxi-workbench/) · [Deploy to Databricks](apps/taxi-workbench/DEPLOYMENT.md) · [Data and asset sources](apps/taxi-workbench/client/public/SOURCES.md)

## Add an interactive table

Give people the part of a spreadsheet they keep exporting data for. In the [table playground](https://dsiem.github.io/effective-analytics/table/), narrow a range with the histogram, then drag across a handful of cells for an instant sum and average.

[![Solar readings sorted by energy, with a range filter, a histogram and statistics for five selected cells](.github/assets/solar-table.png)](https://dsiem.github.io/effective-analytics/table/)

Use `localTable` for rows already in the browser. Use `interactiveTable` when your app manages filters, streams rows or sends queries to a server. Both are available in [`@effective-analytics/table`](packages/table/).

[Try the table](https://dsiem.github.io/effective-analytics/table/) · [See the component](apps/table-playground/main.ts) · [Explore the controls](docs/table/)

## Try a typed query

Define the report against a relation, then supply a couple of rows with `Provider.bind`. TypeScript infers the result, right down to the `bigint` count.

```ts
import { Provider, Q, Scalar } from "@effective-analytics/query";

const Trips = Q.relation("Trips", { zip: Scalar.text });
const pickups = Q.groupCount(
  Q.from(Trips),
  (trip) => ({ zip: trip.zip }),
  "trips",
);

const sample = Q.values(Trips.fields, [{ zip: "10001" }, { zip: "10001" }]);
const report = Q.provide(pickups, Provider.bind(Trips, sample));

type Row = Q.Row<typeof report>; // { readonly zip: string; readonly trips: bigint }
```

With the [quickstart compute instance](packages/query/test/quickstart.ts), `compute.run(report)` returns an Effect that yields `[{ zip: "10001", trips: 2n }]`. Replace the sample with a table or a filtered query and reuse the same aggregation. Effective Query supports PostgreSQL, DuckDB and Spark SQL, including [Databricks SQL warehouses](packages/query/README.md#run-a-report-on-a-databricks-sql-warehouse).

[Follow the walkthrough](packages/query/examples/walkthrough.md) · [Query guide](packages/query/)

## Add Databricks SQL and Genie

[Databricks workspace](packages/databricks-workspace/) supplies the same Effect program with either the viewer’s identity or the app’s credentials. See how [Coffee Shop](apps/coffee-shop/#run-as-the-viewer) keeps query planning and SQL execution under the same viewer.

Choose the [SQL](packages/databricks-sql/) or [Genie](packages/databricks-genie/) client independently. See [Databricks package boundaries](docs/databricks-package-boundaries.md) for entry points and dependencies. The examples below use your workspace URL (`host`) and a server-side access token (`token`).

### Query a SQL warehouse

Supply a `warehouseId` to use Effect SQL with Databricks. The adapter binds the ZIP as a parameter. You can also stream result pages or read Apache Arrow batches.

```ts
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { DatabricksClient } from "@effective-analytics/databricks-sql";

const warehouse = DatabricksClient.layer({
  host,
  warehouseId,
  accessToken: Effect.succeed(Redacted.make(token)),
});

const fares = (zip: string) =>
  SqlClient.use(
    (sql) => sql`
      SELECT COUNT(*) AS trips, AVG(fare_amount) AS average_fare
      FROM samples.nyctaxi.trips
      WHERE pickup_zip = ${zip}
    `,
  );

const rows = await Effect.runPromise(
  fares("10001").pipe(Effect.provide(warehouse)),
);
```

### Ask Genie about the same selection

Use the `spaceId` of a Genie space configured for the trips table. Create the assistant once on the server and pass the current filters with each question.

```ts
import { Effect } from "effect";
import * as ReportAssistant from "@effective-analytics/databricks-genie/report-assistant";

const assistant = ReportAssistant.make(
  { host, token, spaceId },
  {
    table: "samples.nyctaxi.trips",
    filterInstructions: "Match zip to pickup_zip.",
  },
);

const answer = await Effect.runPromise(
  assistant.ask({
    question: "Which drop-off ZIP codes have the highest average fares?",
    filters: { zip: "10001" },
    context: { title: "Fares by pickup ZIP" },
    continuation: null,
  }),
);
```

Display `answer.text` and `answer.tables`. Pass `answer.continuation` with a follow-up question.

Effective Analytics is independently maintained and is not affiliated with or endorsed by Databricks, Inc.
