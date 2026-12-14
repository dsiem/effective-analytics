# Analytics workspaces for Effect UI

Build a replenishment report in a Vite TypeScript app. You'll use the same
five inventory rows for the totals, chart, and table. You can run the report
without a server connection.

For a larger app, jump to [filters](#compose-filters-with-a-report),
[records and comments](#browse-and-annotate-individual-records),
[saved filters](#save-and-apply-filters), [analysis runs](#submit-a-run-and-open-its-history),
[Genie](#embed-genie-chat-in-a-report), or the [workspace frame](#compose-a-workspace).
The [NYC taxi app](https://github.com/dsiem/effective-analytics/tree/main/apps/taxi-workbench/) shows how the pieces fit together.

If you used `pnpm ea create`, dependencies are already declared. Start with
“Forms and writebacks” in your project's README for a local example.
The taxi links below open the full repository.

## Install local packages

Inside this workspace, declare `@effective-analytics/workbench-ui`, `@effective-analytics/table`, and
`@effective-analytics/ui-controls` as `workspace:*` dependencies and install `effect@4.2.1`.
For a separate Vite app, follow the steps below.

From the repository root, install dependencies and pack the packages.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/workbench-ui... run build
pnpm --filter @effective-analytics/ui-controls pack --out "$PWD/ui-controls.tgz"
pnpm --filter @effective-analytics/table pack --out "$PWD/table.tgz"
pnpm --filter @effective-analytics/workbench-core pack --out "$PWD/workbench-core.tgz"
pnpm --filter @effective-analytics/workbench-ui pack --out "$PWD/workbench-ui.tgz"
```

Copy the archives to the root of your Vite app. In `pnpm-workspace.yaml`,
resolve the local packages from the archives.

```yaml
overrides:
  "@effective-analytics/ui-controls": file:./ui-controls.tgz
  "@effective-analytics/table": file:./table.tgz
  "@effective-analytics/workbench-core": file:./workbench-core.tgz
```

Install the packages in your app.

```sh
pnpm add effect@4.2.1 ./workbench-ui.tgz ./table.tgz ./ui-controls.tgz
```

The [external consumer test](../../test/built/workbench-packages.test.mjs)
checks the quickstart against these archives.

## Show query progress

Use `metricSkeleton`, `chartSkeleton` and `tableSkeleton` from
`@effective-analytics/workbench-ui` for the first load. Keep the query's
title and column labels visible. On a refresh of the same data, keep the
last result visible until the new one arrives. Clear it on a scope change.

Import the progress helpers from `@effective-analytics/workbench-ui/query-progress`.

- For one active query, render `pendingQuery(h, "orders", requestKey, cancelMessage)`
  while waiting. Change the key when the request changes. Handle the message
  by stopping the subscription or disabling the query.
- For concurrent reads, provide `progressLayer` once per app, wrap each read
  with `withProgress("orders")`, and subscribe to `notices`. Render
  `querySnackbar(h, reads, cancelById)` once and dispatch `CancelRead` with
  the chosen ID. The [starter](../../apps/starter/src/page.ts) shows this setup.
- A failed read can render `queryFailure(h, "Orders", safeMessage, retryMessage)`
  alongside its inline error. Dismissing the snackbar leaves the inline action available.

The snackbar waits 400 ms before appearing. It shows a timer after five
seconds and a slow query hint after 30 seconds. Skeletons respect reduced motion.

## Run your first report

Use this `index.html` with the usual `vite/client` types. The `data-analytics-ui`
attribute sets the theme for the page. If you're embedding the report in an
existing page, put the attribute on the report container instead.

```html
<!doctype html>
<html lang="en" data-analytics-ui>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Replenishment</title>
  </head>
  <body>
    <div id="root" class="wb-report"></div>
    <script type="module" src="./app.ts"></script>
  </body>
</html>
```

Save this as `app.ts` beside `index.html`. Import the stylesheet once.
It works with or without Tailwind.

```ts
import { Effect, Layer, Schema } from "effect";
import { BrowserHost } from "effect/ui/html";
import * as QueryPage from "@effective-analytics/workbench-ui/query-page";
import "@effective-analytics/workbench-ui/styles.css";
import { recordGrid } from "@effective-analytics/table";
import {
  card,
  formatInteger,
  metricGrid,
  panelHeader,
  seriesChart,
  title,
  type H,
} from "@effective-analytics/workbench-ui";

const Bins = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    available: Schema.Finite,
    target: Schema.Finite,
  }),
);

type Bin = (typeof Bins.Type)[number];

const shortage = (bin: Bin) => Math.max(0, bin.target - bin.available);

export function replenishmentReport<Message>(
  h: H<Message>,
  bins: readonly Bin[],
) {
  return h.section.children(
    metricGrid(h, bins, [
      {
        label: "Units to restock",
        value: (rows) =>
          formatInteger(rows.reduce((sum, bin) => sum + shortage(bin), 0)),
        detail: "To meet all targets",
      },
      {
        label: "Bins below target",
        value: (rows) =>
          formatInteger(rows.filter((bin) => shortage(bin) > 0).length),
        detail: `Of ${bins.length} bins checked`,
      },
    ]),
    h.div.class("wb-report-panels").children(
      card(h, [
        panelHeader(h, { title: "Units to add by bin" }),
        seriesChart(h, bins, {
          title: "Restock quantity by bin",
          kind: "bar",
          label: (bin) => bin.name,
          value: shortage,
        }),
      ]),
      card(h, [
        panelHeader(h, { title: "Stock levels" }),
        recordGrid(h, bins, {
          caption: "Bin stock levels",
          key: (bin) => bin.name,
          headers: ["Bin", "In stock", "Target", "Add"],
          cells: (bin) => [
            bin.name,
            formatInteger(bin.available),
            formatInteger(bin.target),
            formatInteger(shortage(bin)),
          ],
        }),
      ]),
    ),
  );
}

const InventoryReport = QueryPage.make({
  name: "InventoryBins",
  result: Bins,
  load: Effect.succeed([
    { name: "A1", available: 12, target: 20 },
    { name: "A2", available: 5, target: 25 },
    { name: "B1", available: 18, target: 18 },
    { name: "B2", available: 9, target: 24 },
    { name: "C1", available: 16, target: 20 },
  ]),
  heading: (h) => [
    title(
      h,
      "Replenishment",
      "Check each bin against its target and plan how many units to add.",
    ),
  ],
  content: (h, bins) => [replenishmentReport(h, bins)],
});

const root = document.getElementById("root");
if (!root) throw new Error("Missing report container");
Effect.runFork(Layer.launch(BrowserHost.mount(InventoryReport, {}, root)));
```

Run `pnpm exec vite` and open the local URL. You should see **47** units to
restock across **4** bins below target. Try changing A2's stock from 5 to 25.
The total drops to 27, and the chart and table update together.

### Connect your data

Replace `load` with an Effect that returns rows matching `Bins`. Map request
errors to a message the reader can act on. **Try again** reruns the query.
Each attempt has its own Effect scope. You can use `Effect.acquireRelease`
inside `load` to release resources on success, failure, or interruption.
Return data the page can still render after the scope closes.
Give each report a distinct `name`. A parent component can supply services
and embed the report with `InventoryReport(h, { props: {} })`.
See the [embedded report test](test/query-page.test.ts).

Keep a stable key for each row. Cells can render links and buttons, and you can
reuse `binColumns` in a [record explorer](#browse-and-annotate-individual-records).
Hover, tap a point, or focus the chart and use the arrow keys to inspect a
reading. Set `showDataTable: true` to let readers open the full values table.
The chart adapts to its container when you omit `width`. Use `formatValue`
and `formatTick` to supply unit-specific readings and axis labels.

### Connect a chart to a filter or destination

Both `seriesChart` and `chart` accept an optional `action`. Each observation
can emit an Effect UI message, link to a page or stay passive by returning
`undefined`. This example takes the route and messages from the
[generated report](../../apps/starter/src/navigation.ts).

```ts
seriesChart(h, groups, {
  title: "Orders by region",
  kind: "bar",
  label: (row) => row.label,
  value: (row) => row.value,
  action: (row) => ({
    key: row.key,
    pressed: route.search.group === row.key,
    message: Message.Select({ group: row.key }),
  }),
});
```

For a link, return `{ href: AppRoute.Rows.href({ search: { group: row.key } }) }`.
The callback receives the original row even when time sorting moves a point.
Give each observation a stable, unique string `key` when order can change.
Override the accessible `label` to distinguish otherwise identical readings.
Hover and arrow keys inspect values. Activate buttons with Enter or Space.
Actions also appear in the values table, enabled by default for interactive
charts. Keep it available for dense or coincident observations.

### Compare measurements over time

Pass `time: (row) => Date.parse(row.day)` for a time axis. Without `time`,
the chart gives each category the same space. A value of `null` marks a
missing measurement. Zero is a measured value. For a daily series, set
`maxGapMs: 86_400_000` to break the line when observations skip a day.
Supply two named entries in `series` to plot comparable measures on one axis.

The [warehouse dashboard](examples/warehouse/app.ts) shows a searchable
warehouse picker, a two-series stock chart and a KPI with its restock target.
After building the packages, run it from the workspace root with
`pnpm exec vite packages/workbench-ui/examples/warehouse`.

Pass a comparison as a metric's `value` to display the current value,
reference and signed change. Set `better` to `"higher"`, `"lower"`, or
`"neutral"` according to the measure. An optional `formatValue` formats the
current value, reference and absolute change in the same units. To show
just the signed change in a table cell, call `metricChange(h, comparison)`.

## Interactive result tables

Use the [table package](../table/) to add local filtering and sorting or to
connect a controlled table to your own data source. Workbench styles include
the table stylesheet.

## Style the report

| What you want                                           | What to import                                    |
| ------------------------------------------------------- | ------------------------------------------------- |
| The complete default design                             | `@effective-analytics/workbench-ui/styles.css`    |
| Your colors or typography                               | The same stylesheet, followed by your overrides   |
| Your own design on Workbench markup                     | `@effective-analytics/workbench-ui/structure.css` |
| Your own markup and interactions built on the workflows | Just the JavaScript modules                       |

The structural stylesheet keeps essentials such as table scrolling, fixed-row
clipping, chart positioning, visually hidden labels and calendar layout. Supply
your own spacing, colors, focus and selected states when you use it. Both
stylesheets use the same `data-analytics-ui` boundary.

### Theme an embedded report

Use `data-analytics-ui="dark"` or `data-analytics-ui="light"` to select a palette.
An outer mount defaults to light. An empty nested marker inherits its parent.
For a full-page app, put the marker on `<html>` and let the appearance menu
toggle the `dark` class. Separate embeds can have different palettes.

Set custom properties on the mount. Use `light-dark()` when a color should
follow the local palette. Charts and workspace highlights use `--wb-accent` by
default. Set `--wb-chart-color` or `--wb-workspace-highlight` on the mount to
choose a separate color for either role.

```css
.inventory[data-analytics-ui] {
  --wb-primary: light-dark(#6236b3, #cab4ff);
  --wb-primary-hover: light-dark(#512793, #dfd1ff);
  --wb-on-primary: light-dark(white, #201337);
  --wb-accent: var(--wb-primary);
  --wb-radius: 0.75rem;
  --wb-font: system-ui, sans-serif;
}

.inventory .wb-metric-value {
  font-size: 1.5rem;
}
```

The supported palette also includes `--wb-canvas`, `--wb-surface`,
`--wb-foreground`, `--wb-muted`, `--wb-border` and `--wb-panel-border`.
Use these component classes as styling hooks.

| Component          | Parts                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| Report             | `.wb-report`, `.wb-report-panels`, `.wb-card`, `.wb-page-title`, `.wb-panel-header`                         |
| Metrics            | `.wb-metrics`, `.wb-metric`, `.wb-metric-label`, `.wb-metric-value`, `.wb-metric-detail`, `.wb-metric-icon` |
| Chart and table    | `.wb-chart`, `.wb-chart-line`, `.wb-chart-bar`, `.wb-chart-tooltip`, `.wb-table-scroll`                     |
| Form               | `.wb-field`, `.wb-field-label`, `.wb-input`, `.wb-btn`, `.wb-filter-bar`                                    |
| Calendar           | `.wb-date-trigger`, `.wb-date-popup`, `.wb-calendar-grid`, `button[data-selected]`, `button[data-focused]`  |
| Segmented controls | `.wb-segments`, `.wb-segment`, the native checked state and ARIA selection states                           |

The defaults use CSS cascade layers so ordinary application rules can override
them. The scope keeps Workbench rules off sibling content. Host rules such as
`button { ... }` can still reach into a report. Keep global resets in the host
under your control. In a Tailwind app, put `@import "@effective-analytics/workbench-ui/styles.css";`
after `@import "tailwindcss";`. The [taxi app](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/styles.css)
uses the same order and watches the local stylesheet during development.

## Compose filters with a report

Keep the editable `draft` separate from the `applied` filters that produced
the visible rows. In your parent view, render the form alongside the report.
Here `ChangedBin` edits the draft and `ApplyFilters` submits it.

```ts
import { field } from "@effective-analytics/ui-controls";
import { filterPanel } from "@effective-analytics/workbench-ui/filters";

filterPanel(h, {
  label: "Inventory filters",
  fields: [
    field(h, {
      id: "bin",
      label: "Storage bin",
      value: draft.bin,
      onInput: (bin) => ChangedBin({ bin }),
    }),
  ],
  hasChanges: draft.bin !== applied.bin,
  onApply: ApplyFilters(),
});
```

Add a reset message with `onReset`. Put a saved-filter picker or export button
in the optional `toolbar` array. The app owns draft values, URL encoding,
validation and the Effect that loads matching rows. It can pass an `error`
to the panel and an `appliedSummary` to show alongside unapplied changes.

Add a calendar or text box from the [shared controls package](../ui-controls/).

## Compose a workspace

When your report grows into several pages, declare their paths and search
schemas with `Route.union`. Build links with the route constructors and
`print`. Pass the union to `BrowserRouter.layer`. The [taxi routes](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/app/route.ts)
share path constants with the server.

For a full-page workbench, add `data-analytics-ui` to `<html>`. The appearance
menu switches the document palette by toggling the `dark` class on `<html>`.
Call `workspaceFrame` from the page component's view. Supply the
layout and appearance models, map their messages in the parent, and pass
the report component as a child in `content`. The `toolbar`, `controls` and
`headerActions` slots accept additional Effect UI children. For nested pages,
pass `breadcrumbParents` as an ordered array of `{ label, href }` links between
the brand and the current page. Include any filters in each parent URL.

Use `segmentedControlClasses` from `@effective-analytics/workbench-ui` to give tabs and radio
groups the same appearance. Apply `group` to the list and `option` to each
tab or radio button. For a native radio, wrap the input and a span in a label. Apply
`option` to the span immediately after the input. The native radio keeps its
keyboard behavior and the span shows selection and focus.

```ts
view: (h, model) =>
  workspaceFrame(h, {
    brand: {
      name: "Inventory",
      description: "Operations",
      href: "/",
      icon: "route",
    },
    current: "Stock",
    links: [
      {
        id: "stock",
        label: "Stock",
        href: "/",
        icon: "table-2",
        current: true,
      },
    ],
    layout: model.layout,
    theme: model.theme,
    onLayout: (message) => Message.Layout({ message }),
    onTheme: (message) => Message.Theme({ message }),
    contentLandmark: "div", // QueryPage already renders a main landmark.
    content: [InventoryReport(h, { props: {} })],
  });
```

Import `frameSubscriptions`, `frameCommands`, and `FrameBrowser` from
`@effective-analytics/workbench-ui/workspace-frame`. Spread
`...frameSubscriptions(onLayout, onTheme)` into the array returned by the
parent component's `subscriptions` function. Pass the same message mappers
as in the view. The subscriptions send parent messages for the sidebar
shortcut, viewport breakpoint changes, and system theme changes.
[Taxi component](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/app/component.ts)

Include `frameCommands` in the component's dependencies and provide
`FrameBrowser.layer({ themeStorageKey: "inventory.theme.v1" })` when you mount
the component in the browser. Choose a stable local storage key for your app.
Use the same key in its pre-render script to apply the saved theme before the
application loads.
[Taxi browser entry point](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/main.ts)
· [Taxi pre-render script](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/public/theme-init.js)

## Embed Genie chat in a report

Let readers ask about the selection on screen. Pass its schema to
`Assistant.make`. Your server decides which evidence and instructions to
send to Genie. The [Genie client](../databricks-genie/README.md) shows how to
submit a question and retrieve its answer separately.

```ts
import * as Assistant from "@effective-analytics/workbench-ui/assistant";

const Chat = Assistant.make({
  scope: StationSelection,
  connect: (scope) => connectionFor(scope),
  turn: {
    receipt: ReadingTurnReceipt,
    submit: (question) => submitReadingQuestion(question),
    resume: (receipt) => readReadingAnswer(receipt),
  },
  suggestion: (scope) => `What changed at ${scope.station}?`,
  setup: "Connect a Genie space to ask about these readings.",
});
```

Here `connectionFor` returns an Effect with `{ configured, description? }`.
The optional description can identify the actual dataset and filters used.
`submitReadingQuestion` receives `{ scope, question, continuation }` and returns
an accepted receipt. `readReadingAnswer` takes that receipt and returns the
answer text, tables and next continuation. Both callbacks return Effects with a
string error channel and can require services supplied by the parent runtime.
The mounted assistant keeps the receipt and offers **Retry answer** after a failed read. The
retry uses the same receipt. **New conversation** discards it and clears the
conversation. If your API returns the answer in one request, supply `ask` instead of `turn`.

Pass the selection as the assistant's `scope`. Include every filter that
changes the evidence. The assistant compares immutable scopes with Effect's
`Equal.equals`. An equal scope preserves the draft, conversation and pending
work. A changed scope interrupts pending work, checks the new connection and
starts a fresh conversation.

```ts
view: (h, model) =>
  h.main.children(
    model.selection && Chat(h, { props: { scope: model.selection } }),
  );
```

## Save and apply filters

Import `* as SavedFilters` from `@effective-analytics/workbench-ui/saved-filters`. Use
`SavedFilters.makePanel` when readers want to return to a set of filters.
Supply a name, filter schema, an Effect that reads the active filters, and
operations to list, save, pin, and delete filters. Use `describe` for a readable
summary and `href` for a link to the filtered report. Render the panel with
`Panel(h, { props: {} })`.

The panel owns search, cursor paging, editing and delete confirmation. Edits,
pins and deletes use the version the user saw. A failed write refreshes the
list and preserves the draft. The user can save a stale edit as a new filter or
cancel and open the current version.

New filters and copies start private. Creators can share a saved filter
with everyone using the app or make it private again. **Save a copy** creates
an independent draft with the same filters and finding. The server must check
visibility on reads and restrict edits, pins, and deletes to the creator.
Use `SavedFilters.byline(h, row)` for the visible badge and creator name in a
custom list. Use `SavedFilters.attribution(row)` for its accessible description.

For a custom picker, use `SavedFilters.makeSearch` for the infinite query and
`SavedFilters.makeWrites` for the draft and versioned writes. Pass both the
same instance name. Give independent workflows names such as `"Personal"`
and `"Team"` so their layers can share a parent. The taxi picker composes
these operations with its own recent filters, shortcuts, focus and navigation.
[Picker integration](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/features/saved-filters/workflow.ts)

`SavedFilters.fromHttpClient` adapts a generated saved-filters HTTP group to
`SavedFilters.Operations`. Call `pin({ id, version, pinned })` and `remove({ id, version })` with the version displayed to the viewer. It closes each request scope and preserves server
conflict messages. Pass `{ onError, timeout }` to map failures to application
notices and set a request deadline.

## Browse and annotate individual records

Use `RecordExplorer.make` when a reader needs to open a row. Keep the list
small by fetching details on selection. In this example, `load(sort)` reads
the sorted bins and `inspect(bin)` fetches the location. Both return Effects.
The bin name is a stable key. Use an ID if names can change.

```ts
import * as RecordExplorer from "@effective-analytics/workbench-ui/record-explorer";

const stock = RecordExplorer.make({
  name: "InventoryRecords",
  row: BinSummary,
  detail: BinDetail,
  sorts: ["name", "available"],
  key: (bin) => bin.name,
  caption: "Stock levels",
  columns: binColumns,
  load: (sort) => inventory.list(sort),
  inspect: (bin) => inventory.lookup(bin.name),
  inspector: (h, bin) => [h.p(bin.location)],
});
```

For a discussion thread, call `RecordExplorer.makeWithComments` with the same
options and supply `comments.list(row, cursor)` and
`comments.add({ record: row, id, body })`. Return a cursor with each page that has older
comments. Persist the supplied posting ID to support retries after an uncertain
response. The explorer retains drafts by row while the page is mounted.
For typed failures, supply `comments.classifyError(error)` and return
`{ message, denied }`. A denied read hides previously loaded comments until
an authorized read succeeds. If your data sources use Effect services,
provide those services where you mount the explorer.

Render the returned component with `stock(h, { props: {} })`.
Separately named explorers can appear side by side. When rendering the same
explorer definition twice in one parent, give each child its own render key.
Its list subscription streams batches for the current sort. Selecting a row
enables its detail query and, when configured, its comment query. The explorer
renders all rows by default. Set `fixedRowHeight` in CSS pixels to virtualize a table whose rows
all have the same height. Cells clip content to that height.

### Build a custom inspector

If you need a different layout, compose the factories from
`@effective-analytics/workbench-ui/record-explorer`. The [Trips page](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/features/trips/page.ts)
shows how to connect them. Give independent explorers distinct names.

- `recordList` streams pages for the current sort. Keep its model in a
  separate field and pass it to `load`, `update`, and `subscriptions`.
  The last page's `hasMoreMatches` tells you whether the preview hit its limit.
- `recordDetail` loads the selected row. Register `detail.query(select)` in
  the component's queries and provide `detail.layer`. Return `undefined`
  from `select` when nothing is selected. Retry with `$.run(detail.refresh(row))`.
- `commentThread` follows the same query pattern. Use `thread.denial(read)`
  to check access before displaying `thread.rows(editorModel, row, read)`.
  If drafts should survive navigation, keep the [editor](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/features/trips/comment-editor.ts)
  above the page. Retry a post with its original ID, body, and snapshot.

## Submit a run and open its history

Use `RunPage.make` for a submission form, history, and a report that readers
can reopen by URL. Supply a `summary` schema for history rows and a `status`
schema for the selected run. The page calls `phase` to decide when it can
fetch the report.

In this example, `inventoryOptions` supplies the draft and report schemas,
initial draft, heading, form, and result view. The form submits a category.
The [routing test fixture](../../test/built/browser/app.mts) shows how to open a run by URL
and retry a submission.

```ts
import * as RunPage from "@effective-analytics/workbench-ui/run-page";

const inventory = RunPage.make({
  ...inventoryOptions,
  name: "InventoryAnalysis",
  id: Schema.String,
  summary: InventoryRunSummary,
  status: InventoryRunDetails,
  list: inventoryApi.history,
  historyEntry: (row) => ({
    href: runHref(row.id),
    label: row.label,
    detail: row.date,
  }),
  loadStatus: (id) => inventoryApi.run(id),
  phase: (run) => {
    switch (run.state) {
      case "queued":
      case "running":
        return { _tag: "Pending", pollAfter: "3 seconds", text: run.state };
      case "succeeded":
        return { _tag: "Ready" };
      case "failed":
        return { _tag: "Terminal", text: run.reason };
    }
  },
  loadReport: (id) => inventoryApi.report(id),
  submit: (draft, requestId) => inventoryApi.start(draft, requestId),
  idempotency: {
    key: (category) => category,
    retainIdOnFailure: (error) => error.kind === "uncertain",
  },
  submitError: (error) => error.message,
});

inventory.Page(h, {
  props: {
    selected: route._tag === "Run" ? route.params.id : null,
    visit: runAccessVisit,
  },
  onEmit: { Accepted: ({ id }) => Message.Open({ id }) },
});
```

Wire the page into the workspace in three places.

1. Provide `inventory.submissionLayer` above the routes. A pending submission
   can then finish and refresh history even if the reader closes the form.
2. Handle `Accepted` by navigating to the run. Pass its ID as `selected`,
   or `null` for history alone. Increment `visit` on each entry to a run
   so the page checks access again. Keep it stable for filter changes.
3. Choose a submission key that identifies the input. Forms share a pending
   request for the same key. Make the server honor the request ID. If a
   failure leaves acceptance uncertain, return `true` from
   `retainIdOnFailure` to reuse the ID on retry. Success frees the key for
   a deliberate rerun. Retained IDs last only as long as the workspace.

For a custom form, use `RunSubmission.make` from
`@effective-analytics/workbench-ui/run-submission` above the routes. Supply `submit`,
`idempotency`, and an optional `onSettled` Effect.
See the [taxi submission commands](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/features/analysis-runs/commands.ts).

### Use run queries in a custom screen

Call `RunLifecycle.make` from the `@effective-analytics/workbench-ui/run-lifecycle` module when
your page has its own form or layout. Supply the run ID, status, report and
error schemas, two read Effects, and a phase function.
The factory returns a Layer, component query declarations, and two commands
for retrying reads. Use a distinct name for each workflow.

```ts
const Props = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  visit: Schema.Int,
});
const selection = ({ id, visit }: typeof Props.Type) =>
  id === null ? undefined : { id, visit };

const Page = Html.component({
  name: "RunDetails",
  props: Props,
  model: Model,
  message: Message,
  queries: lifecycle.queries(selection),
})
  .make({ init, update, view })
  .pipe(Component.provide(lifecycle.layer));
```

Return `Pending` to schedule another status read, `Ready` to load the
report, or `Terminal` to stop without a report. Render `h.queries.status`
and `h.queries.report`. To retry either read, pass the selected `{ id, visit }`
to `lifecycle.retryStatus` or `lifecycle.retryReport` and run the command
with `$.run`. The taxi page treats denied access as a status so a later
timeout cannot reveal the previous result.
[Taxi queries](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/features/analysis-runs/queries.ts) ·
[Taxi page](https://github.com/dsiem/effective-analytics/blob/main/apps/taxi-workbench/client/src/features/analysis-runs/page.ts)
