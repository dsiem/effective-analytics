# Effective Analytics

Build database and analytics apps in TypeScript with [Effect](https://effect.website/). Use individual packages to write typed queries, stream results or add an interactive table. Combine them to build a dashboard where readers can follow a metric back to the records behind it.

[Try the examples](https://dsiem.github.io/effective-analytics/) · [Adapt the workbench](docs/integration.md)

## Libraries

| Package                                                           | Use it to                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| [`@effective-analytics/query`](packages/query/)                   | Compose typed queries and bind data sources.                  |
| [`@effective-analytics/sql-warehouse`](packages/sql-warehouse/)   | Stream Databricks results with Effect SQL.                    |
| [`@effective-analytics/genie-client`](packages/genie-client/)     | Add Genie conversations to a report.                          |
| [`@effective-analytics/table`](packages/table/)                   | Filter, sort, and explore data in an Effect UI table.         |
| [`@effective-analytics/ui-controls`](packages/ui-controls/)       | Add calendars, form controls, and icons to an Effect UI view. |
| [`@effective-analytics/workbench-core`](packages/workbench-core/) | Share filters across queries, save views and track jobs.      |
| [`@effective-analytics/workbench-ui`](packages/workbench-ui/)     | Build reports, record browsers and workspaces in Effect UI.   |

## Build a reporting workbench

The [NYC Taxi Workbench](apps/taxi-workbench/) shows how to connect a dashboard to a record browser. Apply a date range on **Overview**, then open **Records** to inspect the rows behind the totals. Use `workbench-core` to share filters across queries and `workbench-ui` to build both views.

[![Daily fare revenue, hourly pickup counts and the busiest pickup ZIP codes in NYC Taxi Workbench](.github/assets/taxi-overview.png)](https://dsiem.github.io/effective-analytics/taxi/)

The read-only demo runs in your browser with synthetic data. Deploy the app to Databricks to query live data, ask Genie questions about the current view, share findings in Lakebase and run longer analyses with Jobs. [Review viewer access](docs/integration.md#decide-who-can-see-the-data) before sharing private data.

[Open the workbench](https://dsiem.github.io/effective-analytics/taxi/) · [Source](apps/taxi-workbench/) · [Deploy to Databricks](apps/taxi-workbench/DEPLOYMENT.md) · [Data and asset sources](apps/taxi-workbench/client/public/SOURCES.md)

## Add an interactive table

The table playground shows how to explore results without writing another query. Sort a column, use its histogram to narrow the range, then drag across numeric cells to see their sum and average.

[![Solar readings sorted by energy, with a range filter, a histogram and statistics for five selected cells](.github/assets/solar-table.png)](https://dsiem.github.io/effective-analytics/table/)

Use `localTable` for rows already in the browser. Use `interactiveTable` when your app manages filters, streams rows or sends queries to a server. Both are available in [`@effective-analytics/table`](packages/table/).

[Try the table](https://dsiem.github.io/effective-analytics/table/) · [See the component](apps/table-playground/main.ts) · [Explore the controls](docs/table/)

## Run one report on two databases

[Order Insights](apps/order-insights/) defines a typed report once. A provider connects it to sample rows in DuckDB for local development or a table in Databricks SQL for deployment. Each server plans the query once and binds the selected dates on each request.

[Run the app locally](apps/order-insights/#run-the-demo) · [Read the report](apps/order-insights/src/report.ts) · [Connect to Databricks SQL](docs/databricks-query.md)

## Effective Query

Try the [query playground](https://dsiem.github.io/effective-analytics/query/) to inspect generated SQL and parameters, then run the same plan with different inputs.

The example below defines a grouped count against a typed relation. `Provider.bind` supplies in-memory rows so you can test the aggregation without a database table.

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

The [SQL](packages/sql-warehouse/) and [Genie](packages/genie-client/) clients work independently on a Node server. The examples below use your workspace URL (`host`) and a server-side access token (`token`).

### Query a SQL warehouse

Supply a `warehouseId` to use Effect SQL with Databricks. The adapter binds the ZIP as a parameter. You can also stream result pages or read Apache Arrow batches.

```ts
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { DatabricksClient } from "@effective-analytics/sql-warehouse";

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
import * as ReportAssistant from "@effective-analytics/genie-client/report-assistant";

const ask = ReportAssistant.make(
  { host, token, spaceId },
  {
    table: "samples.nyctaxi.trips",
    filterInstructions: "Match zip to pickup_zip.",
  },
);

const answer = await Effect.runPromise(
  ask({
    question: "Which drop-off ZIP codes have the highest average fares?",
    filters: { zip: "10001" },
    context: { title: "Fares by pickup ZIP" },
    continuation: null,
  }),
);
```

Display `answer.text` and `answer.tables`. Pass `answer.continuation` with a follow-up question.

Effective Analytics is independently maintained and is not affiliated with or endorsed by Databricks, Inc.
