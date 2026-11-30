# Effective Analytics Workbench

Effective Analytics Workbench is a TypeScript starter for building analytics
apps on Databricks with Effect and Effect UI. Adapt it to your own data, or reuse
its packages for analytics, SQL Warehouse access, Genie, and UI components.

The included NYC taxi demo uses Databricks SQL to explore historical trips,
Genie to answer questions about the current view, Lakebase to save shared work,
and Databricks Jobs to run analyses.

This project is independently maintained and is not affiliated with or endorsed by Databricks, Inc.

[Deploy the workbench](DEPLOYMENT.md) ·
[Use your own data](#use-your-own-data) ·
[Integration patterns](docs/integration.md) ·
[Effect UI migration notes](docs/effect-ui-migration.md) ·
[Reuse the SQL adapter](packages/sql-warehouse/README.md)

![Walkthrough of the fare revenue chart, sorted trips, a fare breakdown with a sample comment, and a route reliability report.](.github/assets/nyc-taxi-demo.gif)

The walkthrough uses real January 2016 yellow taxi records with fictional
names and a sample comment. ZIP codes are approximated from taxi zones.
[NYC Taxi and Limousine Commission trip data](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page)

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

Each Databricks binding can use the app service principal (the default) or the
signed-in user. For example, the trip explorer can read trips with the viewer’s
Unity Catalog permissions and store comments with the app’s Lakebase role.
[Configure execution identities](DEPLOYMENT.md#choose-the-identity-for-each-primitive)

Run `pnpm run check` to verify a change. [Browser and deployment checks](DEPLOYMENT.md#verify-the-app)

[Taxi data and asset sources](client/public/SOURCES.md)
