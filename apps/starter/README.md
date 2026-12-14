# Your first report

Use Node 22.23.5 and pnpm 11.29.0. Run `pnpm install` and `pnpm dev`, then
open the URL printed by Vite (normally http://127.0.0.1:3080). If the port
is busy Vite picks another. Pin one with `DATABRICKS_APP_PORT=3091 pnpm dev`.
The first install needs registry access or cached third-party dependencies.
If an offline install unexpectedly misses the cache, compare `pnpm store path`
in both directories. A project on another volume can use a separate store.
Use the same volume or pass your existing store root to `pnpm install --offline --store-dir <root>`.

Select a bar with a click, Enter or Space. Open **Table**, copy its URL and
reload. Back returns to the chart with the same selection. Select the bar
again or choose **All rows** to reset.
Open **Groups** to sort every group in the preview and follow a row link
to its records. Local table filters and sorts stay in the table.

Local development uses **synthetic data**. The generator chooses the first
text column other than an ID, falling back to the first column. It writes
the choice into `src/chart.ts` so adding a column cannot change old links.
The chart and table describe the same preview of up to 250 rows.
Set an order before the limit if the rows must be repeatable.

[Change the measure](#plot-a-measure) · [Link a chart](#connect-charts-filters-and-links) · [Open a record](#open-a-record) · [Forms and writebacks](#forms-and-writebacks) · [Filter on the server](#whole-table-totals-and-server-filters) · [Keep charts interactive](#keep-a-chart-active-while-details-load) · [Page through results](#keep-totals-stable-on-next) · [Deploy](#deploy-the-generated-project)

## Make it yours

1. Change the title in [src/report.ts](src/report.ts). Edit the query there
   to change the preview. The API derives its row type from that query.
2. [src/fields.ts](src/fields.ts) declares the logical relation.
   [src/data.ts](src/data.ts) owns the fixture and physical table name.
   [src/read.ts](src/read.ts) binds the same query to either data source.
3. [src/chart.ts](src/chart.ts) sets the grouping and measure.
   [src/page.ts](src/page.ts) renders the chart and table with Effect UI.
   [src/navigation.ts](src/navigation.ts) owns the routes and messages.
   [src/client.ts](src/client.ts) loads the report and handles refresh.
   [src/style.css](src/style.css) sets the visual style.
4. Run `pnpm check` in your generated project to verify the query and build
   the app. Run `pnpm start` to serve the build.

## Plot a measure

For the studio example, replace the `chart` object in `src/chart.ts` with
the following. A bar now shows the number of pieces and selects the
dispatches that contributed to it.

```ts
export const chart = {
  title: "Pieces by studio",
  group: (row: Row) => row.Studio,
  measure: (rows: readonly Row[]) => rows.reduce((n, r) => n + r.Pieces, 0),
};
```

Rows stay typed until `localTable` needs display
cells. Changing its `key` clears the previous selection's table filters.
For a derived measure, compute the field in your query first. For example,
with integer inventory columns the following shows only shortages.

```ts
export const preview = source.pipe(
  Q.select((r) => ({
    ...r,
    Shortage: Q.subtract(r.Target, Q.add(r.OnHand, r.Inbound)),
  })),
  Q.where((r) => Q.gt(r.Shortage, 0)),
  Q.orderBy((r) => [Q.desc(r.Shortage), Q.asc(r.SKU)]),
  Q.take(Q.literal(Scalar.int4, limit)),
);
```

Keep fixtures typed as `SourceRow[]`. The output type `Row` now includes
`Shortage`. Add a test comparing the displayed total with an independent sum
of `Math.max(0, Target - OnHand - Inbound)` over a small fixture.

## Customize the theme

The starter uses the same slate accent as the taxi and Coffee Shop apps.
Change `--wb-accent` at the top of [src/style.css](src/style.css) to recolor
the logo, links, focus rings and charts together. For example, try indigo.

```css
html[data-analytics-ui] {
  --wb-accent: light-dark(#4338ca, #a5b4fc);
}
```

Leave `data-analytics-ui` empty on `<html>` to follow the system, or set it to
`"light"` or `"dark"` in `index.html`. Use `--wb-chart-color` for a separate
series color. Workbench cards and controls use the shared surface, border,
text and primary button tokens. Keep overrides on the same root element.

## Connect charts, filters and links

`seriesChart` calls `action` with the original row. Return a message from a
bar, line or area point. The starter applies that message to the current
route with `Router.patchSearch`. A second chart or a form can send exactly
the same message.

```ts
action: bar => ({
  key: bar.key,
  pressed: search.group === bar.key,
  message: Message.Select({ group: bar.key }),
}),
```

To drill straight into a table, replace the action with a link. Opening in
a new tab and copying the destination work like any other anchor.

```ts
action: bar => ({
  key: bar.key,
  href: AppRoute.Rows.href({ search: { ...search, group: bar.key } }),
}),
```

For a timeline, choose `kind: "line"` or `"area"` and supply
`time: row => Date.parse(row.day)` for ISO dates. Set `maxGapMs: 86_400_000`
to break the line across missing days. Use `null` for missing values.
See `node_modules/@effective-analytics/workbench-ui/README.md` for multiple
series and custom formatting.

Use a stable public identifier for `group`. The starter puts the selected
dimension value in browser history. Replace it with a non-sensitive key
or keep selection in the component model for private data. The default
`groupKey` reserves `~` for null, empty and escaped strings. Never use a
formatted label or a bar's position as its identity.

The router subscription supplies the applied state, including Back and
Forward. Use `history: "push"` for committed changes, `"replace"` for live
edits and local model fields for drafts. Declare a route once in `AppRoute`.
The server reads the same paths. Add its label to `pages` for a navigation
tab. Put shared filters in `search`, and page-specific fields on just that
route. Use `sharedSearch(route)` to carry filters without a cursor or record ID.

## Forms and writebacks

For an editable example use `pnpm ea create ../approvals --workflow` in the
checkout. It also works alongside `--table` and `--schema`. For an existing
app, generate the example in a separate folder and copy the parts you need.

1. Select a chart group. Open **New request**, submit an empty form, then
   enter a request and reviewer. Visit **Table** and go Back. Your draft
   stays in memory during navigation and clears on a full reload.
2. **Send for review** saves the request and its selected group. Open
   **Reviews** in two tabs. Approve in one and return the same request in
   the other. The first decision wins. Follow the link to the original rows.
3. Restart the server. Saved requests live in `.local/reviews.sqlite`, outside
   the deployment directory. Node 22 may print an experimental SQLite warning.

### Adapt the example

- **Contract.** In `src/workflow/api.ts` describe each intent with
  `Schema.TaggedStruct`. The POST endpoint validates the payload and returns
  a typed ticket. Add the reviews group to the API in `src/report.ts`.
- **Server.** Register handlers in `src/routes.ts`. In `src/workflow/store.ts`
  scope the database with `Effect.acquireRelease`. Bind parameters and guard
  transitions in SQL. A repeated operation with the same ID and values succeeds.
  A competing decision gets HTTP 409. See `test/workflow.test.ts`.
- **Draft.** In `src/workflow/model.ts`, use `Validation.make` with the
  same schemas as the server. In `src/workflow/views.ts`, render the fields
  with `Form` and `Field`. The mounted child in `src/workflow/page.ts`
  owns the draft. If a parent owns it, keep router `Props` limited to
  the route, extend `Model`, initialize extra fields in `init` and use
  `$.evolve({ route })` on navigation. Key record drafts by stable ID.
- **Command.** Reuse the generated `ApiClient` and endpoint names. Register
  both services with `Component.provide(Layer.merge(Queue.layer, Save.layer))`
  on the child, or provide the command layer alongside `...queryLayers` at
  the root. The root derives layers for registered queries only.

```ts
const endpoint = { api, client: ApiClient, group: "reviews" } as const;
// Keep the cancellable Queue service from src/workflow/page.ts.
class Save extends UiHttpApi.CommandService<Save>()("Save", {
  ...endpoint,
  endpoint: "save",
  invalidates: () => [Queue],
}) {}
```

In `update`, set the pending state and run `Save.make({ payload }).pipe(Command.match({ onSuccess, onFailure }))`
with `$.evolve(...).run(...)`. Disable repeat submits while pending.
**A lost response can follow a committed write.** The affected query can
refresh even on failure. Compare the returned row with the original ID and
values on both command completion and query change. Retry with the same
payload when still unconfirmed. After a reload, check Reviews before
starting a new request.

On **Reviews**, assignments awaiting your decision come first. The local demo
lets you play both roles. In Lakebase, only the assigned reviewer sees
**Approve** and **Return**. If the reviewer directory is empty, the requester
can keep typing and use **Refresh reviewers** after an operator adds someone.

### Host reviews in Lakebase

Generate with both `--table` and `--workflow`. Local development uses SQLite
on loopback. Hosted reviews stay disabled until you set `REVIEW_DATA_API_URL`.
The app sends the viewer's forwarded OAuth token to the Lakebase Data API.
PostgreSQL uses `current_user` to identify the requester and assigned reviewer.

1. Follow [deployment](#deploy-the-generated-project). In the Databricks App's
   [user authorization settings](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/auth)
   request both `sql` for the warehouse and `postgres` for reviews. Serve the
   app behind the authenticated Apps proxy. Viewers must consent to the scopes.
2. Use a dedicated Lakebase database with a separate project owner. The owner
   cannot be a Data API viewer. Enable the [Data API](https://docs.databricks.com/aws/en/oltp/projects/data-api/)
   and expose only `public`. As the database operator, run
   `src/workflow/setup.sql` in the SQL editor. It installs two RPCs and keeps
   the tables in `ea_reviews`. Repeating setup preserves existing requests.
3. Provision each requester and reviewer using SQL. Replace the example
   addresses with Databricks usernames. Create each role once using
   `databricks_create_role`. Roles created in the Add role UI cannot be
   granted to `authenticator`. Keep viewers free of elevated privileges.

   ```sql
   CREATE EXTENSION IF NOT EXISTS databricks_auth;
   SELECT databricks_create_role('alex@example.com', 'USER');
   SELECT databricks_create_role('ava@example.com', 'USER');
   GRANT "alex@example.com", "ava@example.com" TO authenticator;
   GRANT ea_review_user TO "alex@example.com", "ava@example.com";
   INSERT INTO ea_reviews.reviewers (label, role_name)
   VALUES ('Ava', 'ava@example.com');
   ```

4. Copy the database's Data API URL from the API tab. Add this entry under
   `env` in `app.yaml`, replacing the example URL. Leave off the schema and
   function path. Stage and deploy again.

   ```yaml
   - name: REVIEW_DATA_API_URL
     value: "https://ep-example.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres"
   ```

5. Sign in as Alex and submit a request to Ava. Alex should see the request
   without decision controls. As Ava, approve it and reload. A third
   provisioned viewer should see neither the request nor its decision.
   Delete Ava's directory entry to revoke reviewer access. Restoring the
   same role name restores access to prior assignments. Review assignments
   and history before reusing or renaming an identity.

The group link shares its label with the reviewer. Use public group keys.
Following a link queries the warehouse with the reader's own permissions.
A decision only updates the request. Before changing an underlying business
record, verify its ID, permissions and business limits against trusted data.

Declare a hosted method with `Lakebase.method("ea_review_save", { parameter:
"change", input: Change, output: Schema.NullOr(hostedTicket) })`. Supply the
endpoint once with `Lakebase.layer(endpoint)`. A handler calls the bound
method with its review intent. The current request supplies the credential.
See `src/workflow/hosted.ts` for the queue and commit methods.

Treat every Data API caller as able to call the RPCs directly. Keep authorization
and data invariants in PostgreSQL. The server validates responses and maps
denied and conflicting changes to HTTP 403 and 409. It never falls back to
an app credential or SQLite for a hosted request.

## Open a record

The synthetic studio fixture has a unique text key `Dispatch_ID` like
`D-1001`. For your own data choose an explicit, stable public identifier.
Row indices change with sorting and paging.

For an orders preview with a unique public bigint `order_id`, add this
case to `AppRoute` in `src/navigation.ts`. Leave it out of `pages`.

```ts
Order: Route.make("/order", { search: { ...search, id: field } }),
```

Accept `route: AppRoute` in `payloadFor`, destructure `const { search } = route`
and keep the group check. Import `Option` from `effect` and `Scalar` from
`@effective-analytics/query`. Check the ID before returning a payload.

```ts
if (route._tag === "Order") {
  const { id } = route.search;
  if (
    typeof id !== "string" ||
    Option.isNone(Schema.decodeUnknownOption(Scalar.int8.schema)(id))
  )
    return undefined;
}
```

Add `link` beside `cells` in the detail table in `src/page.ts`. It receives
the original typed row, even when the reader sorts or filters the table.

```ts
link: row => ({
  label: "Order " + row.order_id,
  href: AppRoute.Order.href({ search: { ...search, id: String(row.order_id) } }),
}),
```

In `table()`, before the `Groups` case, handle the new page. This example
opens only records in the current selection. For a full dataset use a
separate parameterized query keyed by the ID and the viewer's filters.

```ts
if (route._tag === "Order") {
  const order = visible.find((row) => String(row.order_id) === route.search.id);
  return order
    ? h.h2.children("Order " + order.order_id + " · " + order.region)
    : h.p.children("Order unavailable in this preview.");
}
```

Use `recordGrid` for fully custom cells. See
`node_modules/@effective-analytics/table/README.md`.

## Whole-table totals and server filters

For orders with a non-null text `region`, integer `units` and unique bigint
`order_id`, let the server filter before limiting. Use the same filter for an exact count
and sum across **all** matches. In `src/report.ts`, replace the block from
`preview` through `initial` with the following.

```ts
const region = Q.param("region", Scalar.nullable(Scalar.text));
const matching = source.pipe(
  Q.where((r) => Q.or(Q.isNull(region), Q.eq(r.region, region))),
);
export const preview = matching.pipe(
  Q.orderBy((r) => [Q.desc(r.order_id)]),
  Q.take(Q.literal(Scalar.int4, limit)),
);
export type Input = Q.Input<typeof preview>;
export const initial: Input = { region: null };

export const summary = Q.aggregate(
  matching,
  () => ({}),
  ({ rows }) => ({ orders: rows.count(), units: rows.sum((r) => r.units) }),
);
export const totals = report("totals", summary);
```

Register both endpoints with `.add(records.endpoint, totals.endpoint)`.
The existing detail handler already forwards the typed payload.

In `src/routes.ts`, import `summary` and `totals`. Add one entry to
`group.handleAll`. The shared `serve` function supplies the local or
viewer-scoped compute and applies the same error and response policy.

```ts
totals: serve(totals, ({ run, provider }, input) =>
  run(Q.provide(summary, provider), input),
),
```

In `src/navigation.ts`, change `search` to `{ group: field, region: field }`.
Keep the group validation in `payloadFor`, replace `return initial` with
the following, and remove the unused `initial` import.

```ts
const { region } = search;
if (region === undefined) return { region: null };
return typeof region === "string" && region.trim().length > 0
  ? { region }
  : undefined;
```

In `src/client.ts`, import `totals` from `./report.js`. Declare this service
above `queries`. The generated `reportStream` gives each read its own timer
and cancel action in the shared snackbar.

```ts
export class Totals extends Query.StreamService<Totals>()("Totals", {
  args: { payload: totals.contract.input },
  success: totals.success,
  error: reportError,
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer(({ payload }) =>
    ApiClient.use(({ reports }) => reports.totals({ payload })).pipe(
      reportStream("order totals"),
    ),
  );
}
```

Add one entry to `queries` in the same file. `fromRoute` passes the validated
input and the route. Returning `undefined` disables the read. Effect keys
results by the arguments you return, so changing a local selection or cursor
leaves this count alone. The starter derives the layers and refresh command
from `queries`.

```ts
totals: fromRoute(Totals, ({ region }) => ({ payload: { region } })),
```

In `src/page.ts`, import `metricSkeleton` from `@effective-analytics/workbench-ui`.
Add this before the dashboard's final return and insert `count` before
`detail` in its children. Keep the existing `Pending` component mounted once.

```ts
const count = readView(h, h.queries.totals, {
  label: "Order totals",
  retry: Message.Refresh(),
  loading: () => metricSkeleton(h, "Matching orders"),
  show: (value) => h.p.children(String(value[0]!.orders) + " matching orders"),
});
```

In the detail view, import `AsyncResult` from `effect/reactivity` and
use `AsyncResult.isSuccess(h.queries.totals)` before
reading `h.queries.totals.value[0]!.orders`. Set the table's `truncated` flag
when the count exceeds `BigInt(rows.length)`. Compare `/?region=West`
and `/`. The two requests can see different snapshots if the source changes.
Bar selections still filter the preview locally.

For decimal totals, an aggregate can return more fractional digits than the
source column. For example, `456.800000000` represents exactly 45,680 cents.
See the checked conversion in [the drilldown test](test/drilldown.test.ts).
Reject nonzero sub-cent digits unless you have an explicit rounding rule.

For a regression test, increase the generated sample to 360 rows. Check
that an unfiltered count is 360 while the preview stops at 250, West has
90 matching rows and an unknown region returns an empty preview with a
zero count. Compare sums with the fixture, including nulls. See
`node_modules/@effective-analytics/query/README.md` for more query examples.

## Keep a chart active while details load

Continue the orders example. A chart built from the filtered preview loses
the other regions. Give it a separate query over the unfiltered source.
For a small, public region dimension, declare this before `api` in
`src/report.ts`. Add `regions.endpoint` to the group. In `src/routes.ts`,
import `regions` and `byRegion`, then copy the totals handler with these
names in place of `totals` and `summary`.

```ts
export const byRegion = Q.aggregate(
  source,
  (r) => ({ region: r.region }),
  ({ key, rows }) => ({ ...key, orders: rows.count() }),
);
export const regions = report("regions", byRegion);
```

In `src/client.ts`, copy the `Totals` service with class and service name
`Regions` and replace `totals` with `regions` throughout. Use `reportStream("regions")`. Add this to `queries`.

```ts
regions: fromRoute(Regions, () => ({ payload: {} })),
```

For a page-specific chart, read the second argument. For example,
`fromRoute(Regions, (_, route) => route._tag === "Overview" ? { payload: {} } : undefined)`.
Render that result only on Overview. The same pattern lets the Table page
load details on demand while totals stay mounted across pages.

Remove the preview's `groupChart` call. Add this picker before `count` in the dashboard. A second click clears the region.
Each link starts on the first page. Omit the old region and local group
when changing region, and keep any other shared filters.

```ts
const other = Struct.omit(search, ["region", "group"]);
const picker = readView(h, h.queries.regions, {
  label: "Regions",
  retry: Message.Refresh(),
  loading: () => chartSkeleton(h, "Orders by region"),
  show: (value) =>
    seriesChart(h, value, {
      title: "Orders by region",
      kind: "bar",
      label: (r) => r.region,
      value: (r) => Number(r.orders),
      action: (r) => ({
        key: r.region,
        href: AppRoute.Overview.href({
          search:
            search.region === r.region ? other : { ...other, region: r.region },
        }),
      }),
    }),
});
```

Delay a detail response, then choose another region. The chart should
stay usable, the previous rows should disappear during loading and the
last selection should win. Only details and their totals should reload.

## Join tables and page through results

Run `pnpm test` and open [the drilldown example](test/drilldown.test.ts).
It joins shipments and hubs, counts late deliveries, sums positive delays
and fetches two pages. It checks null delays and a city with no matches.

- For a second table, generate a distinct declaration from the checkout
  with `pnpm ea inspect main.ops.hubs --relation Hubs --out ../dispatch/src/hubs.ts`.
  Adjust the destination and add `--schema path/to/hubs.json` for offline use.
  In `src/read.ts` use `Provider.merge` for both bindings. Supply
  `Provider.bind(Hubs, Q.values(Hubs.fields, hubs))` locally and
  `Provider.table(Hubs, "warehouse", ["ops", "hubs"])` for a table in
  the same catalog. Check that the join key is unique in the lookup.
- For rates, use `rows.countIf` to count true values. Use `rows.sum(r =>
  Q.when(r.Late, r.Variance))` for late minutes alone. Project `...key`
  to keep grouped fields in the result. Combine counts before dividing.
- For paging, order by a unique, stable key. The example uses
  `pageWindow` to fetch one extra row. Its cursor is the last visible ID.
  Keep the cursor out of the totals input. In the page, use
  `reports.records({ payload: { ...filters, after } })` and
  `reports.totals({ payload: filters })`. Set `after` to null on filter changes.
  Apply `page.fromRows` before rendering, counting or exporting the visible page.
- Add `after: field` only to the Rows route. Validate the string with
  `Schema.decodeUnknownOption(Scalar.int8.schema)` before querying.
  Use `after: String(id)` for Next and clear it in the same patch as a
  filter change with `{ region, after: undefined, group: undefined }`.
  Key separate Query services by their respective payloads so Next only
  fetches details. Keep the table import lazy when switching to `recordGrid`.

### Keep totals stable on Next

Keep the three queries above. In `src/report.ts`, import `pageWindow` from
`@effective-analytics/workbench-core/contracts`, replace `preview` and set
`initial` to `{ region: null, after: null }`. Use a unique ascending bigint ID.

```ts
export const page = pageWindow(5);
const after = Q.param("after", Scalar.nullable(Scalar.int8));
export const preview = matching.pipe(
  Q.where((r) => Q.or(Q.isNull(after), Q.gt(r.order_id, after))),
  Q.orderBy((r) => [Q.asc(r.order_id)]),
  Q.take(Q.literal(Scalar.int4, page.fetchLimit)),
);
```

In `src/navigation.ts`, declare the cursor only on the table route with
`Rows: Route.make("/rows", { search: { ...search, after: field } })`. Import `Option`
from `effect` and `Scalar` from `@effective-analytics/query` and decode the
cursor. Reject repeated values before decoding.

```ts
export function payloadFor(route: AppRoute): Input | undefined {
  const { region, group } = route.search;
  if (group !== undefined && (typeof group !== "string" || !group))
    return undefined;
  const after = route._tag === "Rows" ? route.search.after : undefined;
  if (region !== undefined && (typeof region !== "string" || !region.trim()))
    return undefined;
  if (after === undefined) return { region: region ?? null, after: null };
  if (typeof after !== "string") return undefined;
  const id = Schema.decodeUnknownOption(Scalar.int8.schema)(after);
  if (Option.isNone(id)) return undefined;
  return { region: region ?? null, after: id.value };
}
```

Import `page` into `src/page.ts`. In the detail success view, drop the
lookahead row and link to the next page.

```ts
const windowed = page.fromRows(value.rows, {
  row: (r) => r,
  cursor: (r) => r.order_id,
});
const next =
  windowed.nextCursor === null
    ? null
    : h.a
        .attr(
          "href",
          AppRoute.Rows.href({
            search: { ...search, after: String(windowed.nextCursor) },
          }),
        )
        .children("Next");
```

Use `windowed.rows` in place of `value.rows` and render `next` with the table.
Keep the preview's local grouping disabled when showing server pages.
Update the preview label and test to use the page size. Test Next, Back
and a filter change mid-page. Next should fetch only details. Changing
region should fetch new totals and details, leaving the picker active.

## Operate warehouse reports

Viewer mode runs up to four reports at once per server process. Set
`WAREHOUSE_MAX_CONCURRENCY` to a positive integer to change that limit.
Each read has 90 seconds for queueing, planning and execution. Requests
share this limit. Each viewer uses their own credentials and results.

After 1.5 seconds the page checks warehouse status under the viewer's
identity. A confirmed `STARTING` shows a snackbar with a spinner and
**Cancel**. If the check fails, the report keeps loading and the slow
query timer still works.

### Name each query and set its slow threshold

The preview uses `reportStream("records")`, which calls `withProgress` in [src/client.ts](src/client.ts).
The chart and table show placeholders while the first result loads. After
400 ms a snackbar shows **Loading records…** and **Cancel**. Elapsed time
appears after five seconds. Set `message` to change the text or `slowAfter`
to change when the slow query hint appears (30 seconds by default).
The server deadline stays at 90 seconds.

```ts
withProgress("recent orders", {
  message: "Loading the latest orders…",
  slowAfter: "1 minute",
});
```

Expand the snackbar to see concurrent reads. Confirmed warehouse startup
takes precedence over the slow query hint. Each row has its own
message, elapsed time in minutes and seconds, and **Cancel** button.
Time starts when the read begins, including the wait before the snackbar
appears. Each retry starts its own timer.
Use distinct labels for the accessible names of the timer and button.
Keep the messages specific enough to tell the rows apart.

For another read, wrap the request Effect in its loader before
`Stream.fromEffect`. Give each query a short label that viewers recognize.

```ts
reports.totals({ payload }).pipe(
  withProgress("order totals", {
    message: "Calculating order totals…",
    slowAfter: "2 seconds",
  }),
  Stream.fromEffect,
);
```

Import `withProgress` and `Cancelled` from `@effective-analytics/workbench-ui/query-progress`.
Include `Cancelled` in the query error schema and handle it separately from
request failures, as the preview does. Each Cancel button stops just that
read. Cancelling an initial load offers **Try again**. Cancelling a refresh
keeps the previous results visible.

Changing a server filter or leaving the report aborts a pending read or
refresh when its last subscriber leaves. Local selections reuse the preview.
Warehouse cancellation is best effort. The server needs to receive the
disconnect and have a statement ID to cancel.

### Trace a slow report

1. In the browser's Network panel, copy the `x-report-id` response header
   from the report request, such as `POST /api/records`.
2. Find that `requestId` in the server's `Warehouse report` log. Check
   `outcome`, `durationMs`, `statementCount` and `statementIds`. A single
   preview can issue both a catalog lookup and the data query.
3. Use those statement IDs in Databricks Query History. The log omits SQL,
   filter values, rows and credentials. Interrupted requests may have no
   response in the browser. Look for `Interrupted` in the server log.

### Benchmark a table preview

Projects generated with `--table` include a local, read-only benchmark.
Use the workspace URL from the chosen Databricks CLI profile and a
warehouse in that workspace. This can start the warehouse and incur charges.

```sh
export DATABRICKS_CONFIG_PROFILE=DEFAULT
export DATABRICKS_HOST=https://your-workspace-host
export DATABRICKS_WAREHOUSE_ID=your-warehouse-id
pnpm run benchmark
```

The command runs the initial preview twice. Match each `Benchmark sample`
to its `Warehouse report` by `requestId`. Compare the row count, latency and
statement count. The timer excludes the warehouse status check and browser
rendering. A cold start requires `warehouseBefore` to be `STOPPED`. If both
samples say `RUNNING`, both measured an active warehouse. The benchmark
never stops a warehouse or clears caches.

## Deploy the generated project

Run `pnpm run stage` in the generated folder. Use the contents of the printed
directory as your Databricks App source. The local package archives in
`vendor/` travel with the app. Keep them in source control alongside the
generated lockfile. No access to the original checkout is needed at runtime.

Apps generated without a table deploy in demo mode. For a table-backed app
the generated app.yaml selects viewer mode. Bind a SQL warehouse resource
named `warehouse`, enable user authorization with the `sql` scope and grant
viewers warehouse and table access. Serve viewer mode only behind the
authenticated Apps proxy. No application credential fallback is used.

Test the deployed app with two viewers with different grants. Check the
source label, the rows and the denied state. A warehouse read can incur costs.
