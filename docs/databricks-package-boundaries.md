# Choosing a Databricks package

Import the client for the service you use. Each client shares workspace
authentication and HTTP utilities. None requires either of the other two
clients at runtime. All package names below use the `@effective-analytics/`
scope.

| Task                                     | Import                                                                            | API                                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Choose the app or viewer identity        | [`databricks-workspace`](../packages/databricks-workspace/)                       | `workspace(host)`, `Workspace`, `ProxyHeaders`                                                         |
| Submit or monitor a job                  | [`databricks-workspace/jobs`](../packages/databricks-workspace/src/jobs.ts)       | `job` for the current identity or `bindJob` for custom HTTP                                            |
| Execute SQL on a warehouse               | [`databricks-sql`](../packages/databricks-sql/)                                   | `DatabricksClient`, `Credentials`, `ResultPage`                                                        |
| Run a report as the app or viewer        | [`databricks-sql/warehouse`](../packages/databricks-sql/src/warehouse.ts)         | `warehouseSession({ host, warehouseId })`, `warehouse`, `makeQueries`, `observeRead`                   |
| Ask Genie a question                     | [`databricks-genie`](../packages/databricks-genie/)                               | Chat, Agent and downloads. Use `databricks-genie/workspace` for `genie(spaceId)`.                      |
| Call a PostgreSQL function as the viewer | [`databricks-lakebase/data-api`](../packages/databricks-lakebase/src/data-api.ts) | `rpc`, `layer`. Also available as `DataApi` from the package root.                                     |
| Connect to PostgreSQL as the app         | [`databricks-lakebase/postgres`](../packages/databricks-lakebase/src/postgres.ts) | `Lakebase.layer` with the optional `@effect/sql-pg` driver                                             |
| Store comments and saved filters         | [`workbench-collaboration`](../packages/workbench-collaboration/)                 | `recordComments`, `savedFilters`. Install the database functions from `workbench-collaboration/setup`. |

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

## Dependency rules

- Workspace owns OAuth, proxy identity, CLI credentials and HTTP transport.
  Jobs uses that transport and adds no runtime dependency. Its only application
  caller is Taxi, so it has a subpath instead of its own release.
- The Databricks clients and `workbench-core` both depend on
  [service-contracts](../packages/service-contracts/). They can be installed
  independently. A run ID decoded from Jobs passes directly into a local
  report reader. Both use the same positive safe integer schema.
- Workspace owns `UpstreamError`, `isWorkspacePermissionDenied` and
  `mapWorkspacePermission`. Import these from `databricks-workspace`.
  Core keeps the SQL report reader, saved-filter errors and collaboration
  HTTP contracts. `workbench-collaboration` uses both core and Lakebase.
- SQL owns Arrow. The [packed Lakebase test](../test/built/lakebase-package.test.mjs)
  installs a clean consumer without Workbench, SQL, Genie, Arrow or the PostgreSQL driver.
  [Starter](../apps/starter/tools/create.ts) includes Lakebase only for a
  generated review workflow. [Coffee Shop](../apps/coffee-shop/stage.mjs)
  stages only the warehouse client and its dependencies alongside the query planner.
