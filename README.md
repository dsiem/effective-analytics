# Effective Analytics Workbench

Effective Analytics Workbench is a TypeScript starter for building analytics
apps on Databricks with Effect and Effect UI. Adapt it to your own data, or reuse
its packages for analytics, SQL Warehouse access, Genie, and UI components.

The included NYC taxi demo uses Databricks SQL to explore historical trips,
Genie to answer questions about the current view, Lakebase to save shared work,
and Databricks Jobs to run analyses.

This project is independently maintained and is not affiliated with or endorsed by Databricks, Inc.

[Try the Pages demo](https://dsiem.github.io/effective-analytics-workbench/) ·
[Deploy the workbench](DEPLOYMENT.md) ·
[Use your own data](#use-your-own-data) ·
[Integration patterns](docs/integration.md) ·
[Effect UI migration notes](docs/effect-ui-migration.md) ·
[Reuse the SQL adapter](packages/sql-warehouse/README.md)

![Animated walkthrough of inspecting daily fare revenue, sorting trips by distance, opening a fare breakdown with a sample comment, and reviewing a route reliability report.](.github/assets/nyc-taxi-demo.webp)

The walkthrough uses real January 2016 yellow taxi records with fictional
names and a sample comment. ZIP codes are approximated from taxi zones.
[NYC Taxi and Limousine Commission trip data](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page)

## Ticket triage

Open **Ticket triage** in the sidebar or go directly to `/tickets`. Press **N**
to create a ticket and **/** to search. Type a category when creating or editing
a ticket. Change status directly in the queue, or open a ticket to edit, close,
or reopen it. Combine filters and group by category, priority, or status.

To run just the queue without taxi data or Genie, install dependencies and run
`TICKETS_ONLY=true pnpm run dev`. Open `/tickets` on the Vite URL. For a built
app, run `pnpm run build` and `TICKETS_ONLY=true pnpm start`.

- With neither `PGHOST` nor `LAKEBASE_ENDPOINT` configured, tickets stay in
  this browser on this origin. The Pages demo uses this mode with example
  tickets. Local tickets do not transfer when you connect a database.
- For a shared queue, configure Lakebase and rerun the [database setup](DEPLOYMENT.md)
  to create `app.tickets` and grant the app access. For a tickets-only installation,
  use `TICKETS_ONLY=true pnpm run db:setup`. Everyone with app access can read
  and update the shared queue. Use refresh to see other people's changes.

## What the taxi demo does

- **Databricks SQL** shows up to 10,000 sorted, filtered trips in **Trip explorer**.
  It also computes the overview charts and the busiest H3 cells on the map.
- **Genie** answers questions using the active filters and explains selected
  charts or map areas. The app displays answers, result tables, and generated SQL.
- **Lakebase** stores saved filters, findings, and comments on trip records.
- **Databricks Jobs** runs a SQL task to compare 90th-percentile trip times by
  pickup ZIP, drop-off ZIP, and time of day.

Effect manages server services and their lifetimes. The server and the Effect UI
client share the same HTTP contract and runtime schemas. [HTTP contract](packages/taxi-contracts/src/api.ts)

## Run an analysis

In **Analysis runs**, select **New run**. Choose the start dates for two
seven-day windows and set the minimum trips per route in each window. Select
**Run analysis**. Open completed reports from **Recent runs** or the run link.

## Build with the workbench packages

Use `@dsiem/workbench-core` to define filtered SQL datasets, bind typed Databricks jobs, and store saved views and record comments. The workbench UI package provides the report components, record explorer, and workspace frame used by the taxi app. [Workbench core package](packages/workbench-core/README.md) · [Workbench UI package](packages/workbench-ui/README.md) · [Genie client](packages/genie-client/README.md)

## Use your own data

Set up the workbench and run it locally with your Databricks CLI login.
[Set up a target](DEPLOYMENT.md#set-up-a-target) · [Develop locally](DEPLOYMENT.md#develop-locally)

| Replace                       | Start here                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Sample data and queries       | [Seed job](jobs/seed-trip-snapshot.sql) and [analytics service](server/src/taxi/analytics.ts)                   |
| API and data types            | [Taxi HTTP contract](packages/taxi-contracts/src/api.ts) and [schemas by feature](packages/taxi-contracts/src/) |
| Filters and views             | [Effect UI features](client/src/features)                                                                       |
| Genie tables and instructions | [Genie resource](resources/genie.yml)                                                                           |
| Route analysis                | [Route reliability SQL](jobs/route-reliability.sql)                                                             |
| Workspace resources           | [Databricks bundle](databricks.yml)                                                                             |

The deployed app uses its service principal for data access. Saved views and
comments are shared across viewers. If your users have different permissions,
enforce record access in the API handlers. [API handlers](server/src/routes.ts)

Run `pnpm run check` to verify a change. [Browser and deployment checks](DEPLOYMENT.md#verify-the-app)

[Taxi data and asset sources](client/public/SOURCES.md)
