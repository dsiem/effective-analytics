# Choosing a Databricks package

Import the client for the service you use. Each client shares workspace
authentication and HTTP utilities. Each can be installed independently. All package names below use the `@effective-analytics/`
scope.

| Task                                     | Import                                                                            | API                                                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Choose the app or viewer identity        | [`databricks-workspace`](../packages/databricks-workspace/)                       | `workspace(host)`, `Workspace`, `ProxyHeaders`                                                                               |
| Submit or monitor a job                  | [`databricks-jobs`](../packages/databricks-jobs/)                                 | `job` for the current identity or `bindJob` for custom HTTP                                                                  |
| Execute SQL on a warehouse               | [`databricks-sql`](../packages/databricks-sql/)                                   | `DatabricksClient`, `ResultPage`                                                                                             |
| Run a report as the app or viewer        | [`databricks-sql/warehouse`](../packages/databricks-sql/src/warehouse.ts)         | `warehouseSession({ host, warehouseId })`, `warehouse`, `makeQueries`, `observeRead`                                         |
| Ask Genie a question                     | [`databricks-genie`](../packages/databricks-genie/)                               | Chat, Agent and downloads. Use `databricks-genie/workspace` for `genie(spaceId)`.                                            |
| Call a PostgreSQL function as the viewer | [`databricks-lakebase`](../packages/databricks-lakebase/src/data-api.ts)          | `Lakebase.method`, `Lakebase.layer`                                                                                          |
| Connect to PostgreSQL as the app         | [`databricks-lakebase/postgres`](../packages/databricks-lakebase/src/postgres.ts) | `LakebaseSql.layer` with the optional `@effect/sql-pg` driver                                                                |
| Store comments and saved filters         | [`workbench-collaboration`](../packages/workbench-collaboration/)                 | `Collaboration.comments`, `Collaboration.savedFilters`. Install the database functions from `workbench-collaboration/setup`. |

## Where identity belongs

[Coffee Shop](../apps/coffee-shop/src/report.ts) uses one warehouse session
and selects a fresh viewer layer for each request. Planning, execution and
paging all use the same identity. For a server that already provides
`Workspace`, use `warehouse({ warehouseId })` directly.

[Taxi](../apps/taxi-workbench/server/src/workspace.ts) shares an app identity
across the warehouse, Genie and Jobs. [Collaboration](../apps/taxi-workbench/server/src/collaboration.ts)
resolves the viewer's forwarded token on every Data API call. Only the
[installer](../apps/taxi-workbench/scripts/lakebase.ts) uses the app's
PostgreSQL pool. Granting access to a warehouse does not grant access to
that database.

## Where collaboration belongs

[Workbench collaboration](../packages/workbench-collaboration/) uses Lakebase
to store comments and saved filters. It owns both sides of that protocol.
The viewer client translates database results into workbench errors such as
`SavedFilterConflict`. The owner installer defines the functions that return
those results. They share the same page sizes so the SQL queries fetch the
extra row needed to compute the next cursor.

Taxi supplies its record and filter schemas and adds database policies during
setup. Other workbenches can supply their own. A custom workflow such as
[Starter reviews](../apps/starter/src/workflow/hosted.ts) can use the Data API
directly without installing collaboration.

## Where job execution ends

[Databricks Jobs](../packages/databricks-jobs/) owns submission, retry tokens,
history and status. Its `/contracts` entry point lets the browser validate
links and display state without loading the server client. [Taxi](../apps/taxi-workbench/server/src/analysis-runs.ts)
verifies the job and run on every result request. It returns HTTP 409 until
the run succeeds and HTTP 503 if a completed run has no report.

[Local runs](../packages/workbench-core/#submit-a-local-sql-analysis) save inputs
and results in one PostgreSQL transaction. There is no pending state. A missing
report means the local run was not found. The two paths share a
[SQL reader](../packages/workbench-core/src/reports.ts) that returns an optional
report. Each supplies its own ID schema. The compiler keeps `LocalRunId` and
`JobRunId` distinct even when both hold the same number.

## Dependency rules

- Workspace owns OAuth, proxy identity, CLI credentials, HTTP transport and
  request failures. SQL, Jobs, Genie and Lakebase each depend on Workspace.
  Consumers supply their own timeout errors to `makeAdmission`. SQL translates
  OAuth failures into `SqlError` and applies the managed storage proxy policy.
- Workbench core owns the SQL report reader, saved-filter errors and collaboration
  HTTP contracts. It can be installed independently of all Databricks clients.
  `workbench-collaboration` uses core, Lakebase and Workspace.
- SQL owns Arrow. The [packed Lakebase test](../test/built/lakebase-package.test.mjs)
  installs a clean consumer without Workbench, Jobs, SQL, Genie, Arrow or the PostgreSQL driver.
  [Starter](../apps/starter/tools/create.ts) includes Lakebase only for a
  generated review workflow. [Coffee Shop](../apps/coffee-shop/stage.mjs)
  stages only the warehouse client and its dependencies alongside the query planner.
