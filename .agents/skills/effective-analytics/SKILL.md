---
name: effective-analytics
description: Create or extend an Effective Analytics app with Effect, inspect a Unity Catalog table, bind a typed query to DuckDB or Databricks SQL, and verify interactive reports, forms and writebacks.
---

# Build an Effective Analytics app

Find the project root first. An Effective Analytics checkout has `apps/starter/tools/cli.ts`.
A generated project has `src/report.ts`, `vendor/` and its own package.json.
Work in the existing project when the request is to change a report. Use the
checkout for scaffolding and inspection. Its CLI runs from source.

## Start with a working report

1. In the checkout, use Node from .nvmrc and run `pnpm install --frozen-lockfile`.
   Inspect `pnpm ea create --help` for current options. Choose a new directory.
2. Run `pnpm ea create ../studio-orders` for a credential-free example. For a named
   table use `pnpm ea create ../orders --table main.sales.orders --columns region,units`.
   For forms or writes start with `pnpm ea create ../approvals --workflow`.
   Combine `--workflow` with the table options when needed.
   For an offline rehearsal add `--schema apps/starter/test/orders.json` to
   the table command. The first install needs registry access or a warm cache.
   In automation pass explicit flags. Reserve `--wizard` for an interactive terminal.
3. In the generated folder run `pnpm install`, `pnpm check` and `pnpm dev`.
   Follow the printed URL. To pin a port use `DATABRICKS_APP_PORT=3091 pnpm dev`.
   Check the source label, select a chart bar, sort Groups, follow a row link
   and verify the Table count, Back and reload.
   For an unchanged studio example, Cove selects 36 of the 84 rows.

## Inspect without sampling

Use `pnpm ea inspect main.sales.orders` from the checkout only when the user
wants live metadata. It executes DESCRIBE and can start the warehouse. Use
DATABRICKS_HOST, DATABRICKS_WAREHOUSE_ID and a matching CLI profile or
server-side DATABRICKS_TOKEN. Never print secrets. For offline work append
`--schema path/to/describe.json`. A minimal synthetic file looks like this.

```json
{
  "columns": [
    {
      "name": "region",
      "nullable": false,
      "type": { "name": "string", "collation": "UTF8_BINARY" }
    }
  ]
}
```

Check live collation against the actual metadata. Use `--columns region,units`
to narrow the projection. Use `--check path/to/src/fields.ts` with the original options to
compare emitted source. Review differences before editing. Never cast unsupported
fields silently. Spark DECIMAL(p,s) reads use exact decimal strings. Keep
them exact when totaling money. A decimal SUM may have more fractional digits than the input.
See test/drilldown.test.ts for converting an exact string like 456.800000000
to cents with Effect BigDecimal and rejecting nonzero sub-cent digits. Do not copy production rows into fixtures.

## Add a workflow

Read “Forms and writebacks” in the generated README. With `--workflow` try
New request → Reviews locally. For an existing read-only app generate a
sibling example from the checkout when available. Preserve existing edits.

- Define a typed intent, result and errors in src/workflow/api.ts. Register
  endpoints in src/report.ts and handlers in src/routes.ts. Keep report
  queries read-only. Verify the target ID, permissions and business rules
  on the server. Use the synthetic Dispatch_ID or a verified stable key.
- In src/workflow/model.ts reuse schemas with Validation.make. Render Form
  and Field in src/workflow/views.ts. Wire them in src/workflow/page.ts.
  Keep drafts in a mounted component, keyed by record when editing multiple
  rows. Separate router Props from Model. On ChangedRoute use $.evolve
  to retain local state. Keep drafts and private values out of the URL.
- Use UiHttpApi.CommandService with ApiClient, group `reviews`, endpoint
  `save` and `invalidates: () => [Queue]`. The queue reads `reviews.list()`.
  Provide the command layer explicitly via Component.provide or alongside
  queryLayers. In update use $.evolve(...).run with Save.make({ payload })
  and Command.match. Guard duplicate submits in update and disable controls.
- A failed transport can still refresh the query after commit. Reconcile
  the original ID and values against the queue before retrying. Reuse the
  same operation ID. Enforce uniqueness and guard status or version in SQL.
  Test invalid input, lost responses both before and after commit, a two-tab
  conflict, draft navigation and persistence across restart.
- SQLite is local demo state. Never enable the demo store on a hosted route.
  For hosted reviews follow “Host reviews in Lakebase” in the starter README.
  Use the Data API with the viewer’s forwarded OAuth token and postgres
  scope. Let PostgreSQL enforce policies using current_user. Only the
  operator grants roles and assigns reviewers. Verify denied reads and
  writes independently. A group link never grants access to the source rows.

## Make the smallest edit that solves the task

- Start at src/fields.ts for logical types. Keep the table name and synthetic
  fixtures in src/data.ts. Keep fixtures consistent with the source relation.
- For a local chart, edit the typed `chart` in src/chart.ts. In the studio app
  use `group: (row: Row) => row.Studio` and
  `measure: (rows: readonly Row[]) => rows.reduce((n, r) => n + r.Pieces, 0)`.
  The generated dimension is pinned. Keep it stable when adding ID fields.
  Change the title too. Keep values typed until the table renders. Changing
  the localTable key resets its filters when the selected group changes.
- In src/report.ts put `Q.where`, `Q.select` and `Q.orderBy` before
  `Q.take(Q.literal(Scalar.int4, limit))` in the source pipe. Keep SourceRow
  for fixtures and Row for the projected data. For server filters use
  `Q.param` and set `initial` to the initial payload. Reuse each named
  parameter declaration across predicates.
- For totals over all matching rows, aggregate before limiting. Follow
  “Whole-table totals and server filters” in the generated README.md or
  apps/starter/README.md. Declare both reports before binding providers, add
  both endpoints and add a `serve` entry for each in group.handleAll in
  src/routes.ts. Keep separate payloads if only one query uses a cursor.
  Test with more rows than the preview limit, including an empty match. Set localTable's
  `truncated` flag when a known total exceeds the displayed count.
- Read test/drilldown.test.ts in the generated app for a runnable two-table
  join with conditional measures and cursor paging. From the checkout use
  `pnpm ea inspect main.ops.hubs --relation Hubs --out ../dispatch/src/hubs.ts`
  for a second declaration. In src/read.ts merge providers for each backend
  with Provider.merge. Verify lookup uniqueness before trusting the join.
- Project `...key` in grouped results. Use `rows.countIf` to count true
  predicates and `rows.sum(r => Q.when(r.Late, r.Variance))` for late minutes.
  In src/routes.ts use Q.provide with the supplied provider. Keep planning, execution and
  subsequent reads inside the viewer's session.asUser(headers) scope behind the
  trusted Apps proxy. Never fall back to app credentials or reuse results
  between viewers. For a shared service identity make that policy explicit.
- For interactive reports read “Connect charts, filters and links” in the
  generated README. In src/page.ts use workbench-ui seriesChart or chart
  with `action: row => ({ key: row.key, pressed: search.group === row.key,
  message: Message.Select({ group: row.key }) })`. Return `{ href }` for a
  real link via AppRoute.Rows.href({ search }). Keep keys unique and public.
  Preserve keyboard controls, inspection and the values table. For daily
  series set time and maxGapMs. For clickable server filters follow “Keep
  a chart active while details load”. Follow ReportData for secondary reads.
  Use Query.StreamService with idleTimeToLive: 0, reportError and
  ApiClient.use(...).pipe(reportStream("short label")). In src/client.ts register
  once in queries via fromRoute(Service, (input, route) => ...). Return
  undefined on pages that don't need this read. Layers and refresh are
  derived automatically. Render each read independently with
  readView from src/read-view.ts. Keep one Pending component mounted for
  grouped progress, timers and cancellation. Use chartSkeleton, tableSkeleton,
  metricSkeleton or skeleton from workbench-ui on initial load. Preserve
  valid data during refresh. Keep inline retry and the picker usable while
  details change. Keep write status separate from cancellable reads.
  Test slow queries, cancellation, retry and reduced motion.
- In src/navigation.ts declare routes once in AppRoute. Add tabs to pages.
  Put page-only fields such as after or id on their own route. Carry other
  filters with sharedSearch(route) and clear the cursor on filter changes.
  For record drilldown use typed localTable rows, cells and link as in
  groupTable or “Open a record” in the README. Use recordGrid for custom cells.
  Keep committed state in AppRoute via Router.subscription. Use Router.patchSearch
  with history "push" for a selection or next page, "replace" for live edits.
  Keep drafts local. Validate repeated or malformed fields in payloadFor and
  return undefined to disable invalid reads. Key each read by server inputs
  only. fromRoute sets dropPrevious. Test deep links,
  keyboard, Back/Forward, stale responses and no refetch on local changes.
- Edit src/page.ts for the Effect UI view, and src/style.css for the theme.
  Follow “Customize the theme” in the generated README. Keep the shared
  slate accent by default. Override --wb-accent on html[data-analytics-ui]
  for branding, use Workbench controls and tokens, and check light and dark modes.
  Keep the table import lazy. Preserve filters on refresh, retry and reload.
  Reset the cursor on filter changes. Use `pageWindow` with a stable unique
  sort key. Render and export only the visible page. Test page boundaries,
  empty matches, retry and reset on desktop and phone. For derived measures
  add an independent fixture calculation to test/report.test.ts.
- For Genie, Lakebase or Jobs, follow the examples in the corresponding README
  under packages/databricks-genie, packages/databricks-lakebase or
  packages/databricks-workspace. Use packages/query/README.md for Metric Views.
  In generated projects look under node_modules/@effective-analytics/ for
  those packages and their README files. Preserve fixture mode.

Run the affected checks again. Distinguish local fixture results from hosted
verification. Use `pnpm run stage` in the generated app for a deployment directory.
Only deploy when requested. Verify consent and different grants with two viewers
before claiming hosted identity isolation.
