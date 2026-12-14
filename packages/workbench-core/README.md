# @effective-analytics/workbench-core

Use the same filters for a record list and the totals that explain it.
The package works with Effect SQL clients. PostgreSQL stores and Databricks
Jobs bindings are separate imports, so you can use just the query helpers.

Inside this workspace, depend on `@effective-analytics/workbench-core` via `workspace:*`.
For another app, run these commands at the repository root and install the
resulting archive alongside `effect@4.2.1` in your app.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/workbench-core pack --out "$PWD/workbench-core.tgz"
```

## Share filters across queries

Imagine a repair shop with several sites. Both queries below select a site.
Only the backlog excludes completed work, so the labor totals include
finished jobs. Move a condition into `predicates` if it should affect both.

```ts
import { dataset } from "@effective-analytics/workbench-core";
import type { Constructor } from "effect/sql/Statement";

export function repairs(sql: Constructor) {
  const orders = dataset(sql, {
    table: sql("work_orders"),
    predicates: (filters: { site?: string }) => [
      filters.site !== undefined && sql`site = ${filters.site}`,
    ],
  });

  return {
    backlog: (site: string) =>
      orders.records({
        fields: { id: sql("id"), hours: sql("hours") },
        filters: { site },
        where: sql`done = 0`,
        orderBy: [sql`hours DESC`, sql`id ASC`],
        limit: 20,
      }),
    laborByTrade: (site: string) =>
      orders.aggregate({
        filters: { site },
        dimensions: { trade: sql("trade") },
        measures: { jobs: sql`COUNT(*)`, labor: sql`SUM(hours)` },
        orderBy: [sql`labor DESC`],
      }),
  };
}
```

Inside `Effect.gen`, run `const rows = yield* repairs(sql).backlog("North")`
to get up to 20 open orders, highest hours first. Each field name becomes
a quoted alias and a key in the row type. Decode its value according to
your driver's wire format.

- Bind filter values through interpolation. For a browser sort control, map
  each choice to a SQL expression you define. For a Unity Catalog table,
  quote the catalog, schema, and table names with the client.
- Supply `dimensions` to group by those fields. Omit them for a single total.
  You can pass a number as the limit or use a typed parameter such as
  `sql.param("INT", "20")` with drivers that support it.
- For custom SQL, insert `orders.where(filters)` as the complete `WHERE` clause.

## Page through a warehouse preview

Import `* as RecordPreview` from `@effective-analytics/workbench-core/record-preview`.
Run `yield* RecordPreview.make(options)` once when the service starts.
Supply a `start(search)` function that applies the requested order and row limit, then returns a `SourcePage` with
`rows`, `truncated`, and a replayable `next` Effect or `null`. Databricks'
`sql.jsonPage` provides this shape directly. `encodePage` converts rows and
their public continuation cursor to the representation for your client.
The instance returns `open(search)` and `page(cursor)`.

The cursor points to another chunk within the selected rows. The
`hasMoreMatches` flag means additional records matched beyond the row limit.
Pass a `cacheable(search)` predicate to reuse encoded results for up to two
searches for 60 seconds. Include all criteria that affect results in the search
key. The service retains up to 256 continuation sessions for 15 minutes in the
issuing process. Supply the errors your transport expects for an expired
cursor and for a chunk whose size changes on retry.

## Rank locations by a measure

Databricks SQL datasets can use `h3Cells` from `@effective-analytics/workbench-core/spark` to
group coordinate pairs into H3 cells. Choose the resolution (0 through 15),
measures, sort direction and maximum cells. Here `readings` is a sensor dataset. The query ranks
only cells with usable coordinates and calibrated readings.

```ts
const hottest = h3Cells(sql, readings, {
  filters: { network: "city" },
  longitude: sql("sensor_lon"),
  latitude: sql("sensor_lat"),
  where: sql`coordinates_valid AND calibrated`,
  resolution: 8,
  measures: { mean_celsius: sql`AVG(temperature)` },
  rankBy: { measure: "mean_celsius", direction: "desc" },
  limit: 100,
});
```

Each row carries its measure values, string H3 ID, center coordinates, GeoJSON
boundary string and the number of matching cells before the limit. Ties sort
by H3 index. Pass the statement to `sql.arrowBatches` for columnar results or
execute it directly for inline JSON.

## Store saved filters and record comments

Use the [Lakebase Data API capabilities](../lakehouse/README.md#add-comments-and-saved-filters)
for storage. This package supplies the HTTP contracts, pagination and errors.

To migrate from the removed `workbench-core/record-comments` and
`workbench-core/saved-filters` exports, import `RecordComments` and
`SavedFilters` from `@effective-analytics/lakehouse/lakebase/collaboration`.
Pass `{ database, record, recordId }` or `{ database, filters }` to `make`.
Remove the viewer and author arguments from each call. The database supplies
both. Filter search includes every stored filter value. Use
`installCollaboration` from `@effective-analytics/lakehouse/lakebase/collaboration-setup`
to install the policies and functions against existing tables. See
[Taxi's migration guide](../../apps/taxi-workbench/DEPLOYMENT.md#upgrade-existing-comments-and-filters).

## Submit a local SQL analysis

Import `* as LocalRuns` from `@effective-analytics/workbench-core/local-runs` for calculations
that fit within one PostgreSQL transaction. Initialize the table with
`LocalRuns.initializeTable`, then call `LocalRuns.make`. Provide an input
codec, a report codec and a calculation that returns an Effect. It can query the
same SQL client inside that transaction. A successful submission commits the
input and report together. Resubmitting the same UUID and input returns the
stored ID. A failed calculation rolls the transaction back.

The store exposes `submit`, `list`, `get`, and `result`. The list returns the
ten most recently completed runs. Each run link can reopen its stored result
after it leaves the list. [Transaction and retry test](../../apps/taxi-workbench/server/test/local-report-runs.test.ts)

## Bind a Databricks job

Use `bindJob` from `@effective-analytics/workbench-core/jobs` for work that runs in
Databricks. The [taxi binding](../../apps/taxi-workbench/server/src/analysis-runs.ts) supplies
two arguments.

1. A transport with an authenticated `request` and `statusOf(error)`. Return
   the HTTP status when available and `undefined` otherwise. The binding maps
   a forbidden request to `PermissionDenied` and a missing run to `JobRunNotFound`.
2. A `JobDefinition` with the job ID, a parameter codec, and a report reader.
   Encode inputs as string parameters and reserve `requested_by` for viewer
   attribution. The reader returns an Effect of an Option. Use
   `sqlJsonReport(sql, table, schema)` for a table with a BIGINT `run_id` and
   a JSON string `report_json`.

The binding calls the transport when you run an operation. Running the same
`list` Effect again fetches fresh history. If the job ID is `null`, operations
fail with `ServiceUnavailable` before calling the transport.

Reuse the request UUID when retrying `submit`. Use `list` for history rows
and `get` for the selected run's inputs and failure details. Their schemas
are `JobRunSummary` and `jobRunDetails(input)`. Call `result` after success.
An earlier read fails with `JobReportPending`.

## Expose the services over HTTP

Import shared schemas from `@effective-analytics/workbench-core/contracts` and tagged
failures from `@effective-analytics/workbench-core/errors`.
Use `savedFiltersGroup`, `recordCommentsGroup` and `collaborationResponse` from
`@effective-analytics/workbench-core/collaboration-http` to attach versioned saved filters and record
comments to an Effect HTTP API. The group factories accept your public paths,
filters and record schema. [Taxi API](../../apps/taxi-workbench/contracts/src/api.ts) · [Handlers](../../apps/taxi-workbench/server/src/collaboration.ts)

To serve a built Vite client from Node, import `* as StaticPages` from
`@effective-analytics/workbench-core/static-pages` and use `StaticPages.layer` for assets
and declared page routes. See [Workbench UI](../workbench-ui/README.md)
for the report components and stylesheet.
