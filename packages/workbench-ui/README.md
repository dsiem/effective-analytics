# Analytics workspaces for Effect UI

Build a replenishment report in a Vite TypeScript app. You'll use the same
five inventory rows for the totals, chart, and table. You can run the report
without a server connection.

For a larger app, jump to [filters](#compose-filters-with-a-report),
[records and comments](#browse-and-annotate-individual-records),
[saved views](#save-and-reopen-views), [analysis runs](#submit-a-run-and-open-its-history),
[Genie](#embed-genie-chat-in-a-report), or the [workspace frame](#compose-a-workspace).
The [NYC taxi app](../../apps/taxi-workbench/) shows how the pieces fit together.

## Install local packages

Inside this workspace, declare `@dsiem/workbench-ui` as a `workspace:*`
dependency and install `effect@4.2.0`. For a separate Vite app, follow the
steps below.

From the repository root, install dependencies and pack both libraries.

```sh
pnpm install --frozen-lockfile
pnpm --filter @dsiem/workbench-ui... run build
pnpm --filter @dsiem/workbench-core pack --out "$PWD/workbench-core.tgz"
pnpm --filter @dsiem/workbench-ui pack --out "$PWD/workbench-ui.tgz"
```

Copy both archives to the root of your Vite app. In its `pnpm-workspace.yaml`,
tell pnpm to use the local core archive for the UI package too.

```yaml
overrides:
  "@dsiem/workbench-core": file:./workbench-core.tgz
```

In the app, run `pnpm add effect@4.2.0 ./workbench-core.tgz ./workbench-ui.tgz`.
The [external consumer test](../../test/built/workbench-packages.test.mjs)
checks the quickstart against these archives.

## Run your first report

Use this `index.html` with the usual `vite/client` types. The `data-workbench`
attribute sets the theme for the page. If you're embedding the report in an
existing page, put the attribute on the report container instead.

```html
<!doctype html>
<html lang="en" data-workbench>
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
import * as QueryPage from "@dsiem/workbench-ui/query-page";
import "@dsiem/workbench-ui/styles.css";
import {
  card,
  formatInteger,
  metricGrid,
  panelHeader,
  recordTable,
  seriesChart,
  title,
  type H,
  type TableColumn,
} from "@dsiem/workbench-ui";

const Bins = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    available: Schema.Finite,
    target: Schema.Finite,
  }),
);

type Bin = (typeof Bins.Type)[number];

const shortage = (bin: Bin) => Math.max(0, bin.target - bin.available);

const binColumns = [
  { header: "Bin", cell: (bin) => bin.name },
  { header: "In stock", cell: (bin) => formatInteger(bin.available) },
  { header: "Target", cell: (bin) => formatInteger(bin.target) },
  { header: "Add", cell: (bin) => formatInteger(shortage(bin)) },
] satisfies readonly TableColumn<Bin>[];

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
        recordTable(h, bins, {
          caption: "Bin stock levels",
          key: (bin) => bin.name,
          columns: binColumns,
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
Keep the table if readers need exact values on touch screens.

The chart adapts to its container when you omit `width`. Hover or use the
keyboard to read long labels. For fractional values, supply `formatValue`
for tooltips and `formatTick` for the axis. By default, tooltips round to integers
and axis labels use compact notation. Use `kind: "area"` for a time series.

## Interactive result tables

Use `localTable` from `@dsiem/workbench-ui` for a bounded array of string or
null cells. Give each result a stable key. Change it when replacing the data
to start with a fresh set of rules.

```ts
localTable(h, {
  key: resultId,
  caption: "Fares",
  columns: [
    { name: "Pickup ZIP", kind: "text" },
    { name: "Fare", kind: "number" },
  ],
  truncated: false,
  rows: [
    ["00123", "12.50"],
    ["10001", null],
  ],
});
```

Give each column a `kind` of `text`, `number`, or `date` to control filtering,
sorting and selection statistics.

The table includes pausable filters, multi-column sorting, an optional Explore
panel, column layout controls, range copying and per-column selection statistics.

For typed rows, streaming or server queries, use `interactiveTable`. Supply
field metadata, raw and displayed values, a committed `TableQuery`, a nullable
`TableDraft` and `defaultTableTools` as the initial tool state. Use
`resetTableResult` when the result order changes to clear stale selections
while retaining the column layout. The `facetValues` callback receives the
other enabled rules so users can see alternatives for the current field.
For standalone controls, compose `tableControls` and `recordGrid` directly.

Keep edits separate until Apply. Validate the
query against your own allowed fields and operations before executing it.
Use the same rule set for the visible preview and any explicit server request.

## Style the report

| What you want                                           | What to import                                  |
| ------------------------------------------------------- | ----------------------------------------------- |
| The complete default design                             | `@dsiem/workbench-ui/styles.css`                |
| Your colors or typography                               | The same stylesheet, followed by your overrides |
| Your own design on Workbench markup                     | `@dsiem/workbench-ui/structure.css`             |
| Your own markup and interactions built on the workflows | Just the JavaScript modules                     |

The structural stylesheet keeps essentials such as table scrolling, fixed-row
clipping, chart positioning, visually hidden labels and calendar layout. Supply
your own spacing, colors, focus and selected states when you use it. Both
stylesheets use the same `data-workbench` boundary.

### Theme an embedded report

Use `data-workbench="dark"` or `data-workbench="light"` to select a palette.
An outer mount defaults to light. An empty nested marker inherits its parent.
For a full-page app, put the marker on `<html>` and let the appearance menu
toggle the `dark` class. Separate embeds can have different palettes.

Set custom properties on the mount. Use `light-dark()` when a color should
follow the local palette. For example, give one report a purple primary action,
a matching chart and more compact figures.

```css
.inventory[data-workbench] {
  --wb-primary: light-dark(#6236b3, #cab4ff);
  --wb-primary-hover: light-dark(#512793, #dfd1ff);
  --wb-on-primary: light-dark(white, #201337);
  --wb-accent: var(--wb-primary);
  --wb-chart-color: var(--wb-primary);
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
under your control. In a Tailwind app, put `@import "@dsiem/workbench-ui/styles.css";`
after `@import "tailwindcss";`. The [taxi app](../../apps/taxi-workbench/client/src/styles.css)
uses the same order and watches the local stylesheet during development.

## Compose filters with a report

Keep the editable `draft` separate from the `applied` filters that produced
the visible rows. In your parent view, render the form alongside the report.
Here `ChangedBin` edits the draft and `ApplyFilters` submits it.

```ts
import { field, filterPanel } from "@dsiem/workbench-ui/filters";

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

Add a reset message with `onReset`. Put a saved-view picker or export button
in the optional `toolbar` array. The app owns draft values, URL encoding,
validation and the Effect that loads matching rows. It can pass an `error`
to the panel and an `appliedSummary` to show alongside unapplied changes.

Import `dateField` and `CalendarRange` from `@dsiem/workbench-ui/filters` for
a date input with a calendar. Pass the current input string as `value` and
handle edits, selections, and clears through `onInput`. Use
`CalendarRange.Bounded({ minDate, maxDate })` to restrict the calendar to an
inclusive range of `YYYY-MM-DD` dates. `CalendarRange.Unbounded()` allows any
date, and `CalendarRange.Unavailable()` disables the calendar trigger.

### Add a date range filter

Use `dateRangeField` to show a selected range in one control. The popup opens
to a calendar and has a **Type dates** action for exact entry.

```ts
import { CalendarRange, dateRangeField } from "@dsiem/workbench-ui/filters";

dateRangeField(h, {
  id: "received-dates",
  label: "Received dates",
  value: draft.received,
  bounds: CalendarRange.Bounded({
    minDate: "2026-03-01",
    maxDate: "2026-03-31",
  }),
  onInput: (update) => ChangedReceived(update),
});
```

Keep `value` as a pair of strings named `from` and `to`. Merge each update into
your latest draft. Typing updates one endpoint and preserves the raw text.
Picking or clearing a range updates both endpoints together. An empty string
leaves that endpoint open. Validate the draft when the user applies the filter.

Give each field a unique `id`. Set `fromLabel` and `toLabel` to override **Start
date** and **End date**, or set `locale` to change the date format and calendar
labels. `CalendarRange.Unbounded()` allows any day.
`CalendarRange.Unavailable()` opens typed entry directly.

### Use your own date field markup

`dateField` renders the public `DateControl` from
`@dsiem/workbench-ui/filters`. Both preserve incomplete edits as text. A picked
day emits an ISO date. Clearing emits an empty string. Set `locale` for calendar
names and `monthLabel` for the month input.

For example, put the clear action next to the input and reuse the default
calendar. Call `popup` on every render. It manages the portal and returns
focus to the trigger when the calendar closes.

```ts
import {
  CalendarRange,
  DateControl,
  dateCalendar,
} from "@dsiem/workbench-ui/filters";

DateControl(h, {
  props: {
    id: "as-of",
    calendarLabel: "Choose stock date",
    value: draft.date,
    bounds: CalendarRange.Unbounded(),
  },
  onEmit: { Changed: ({ value }) => ChangedDate({ value }) },
  view: (date) =>
    h.section.children(
      date.label(h.label).children("Stock date"),
      date.input(h.input),
      date.trigger(h.button).children("Choose"),
      date.clear(h.button).children("Clear"),
      date.popup(h, h.div.class("wb-date-popup"), (calendar) => [
        dateCalendar(h, calendar),
      ]),
    ),
});
```

For complete control, render the supplied calendar parts yourself. The
[default view](src/date-field.ts) shows how to attach the grid, cells, days
and navigation buttons. These parts carry the keyboard and accessibility
behavior even if you omit both stylesheets.

## Compose a workspace

When your report grows into several pages, declare their paths and search
schemas with `Route.union`. Build links with the route constructors and
`print`. Pass the union to `BrowserRouter.layer`. The [taxi routes](../../apps/taxi-workbench/client/src/app/route.ts)
share path constants with the server.

For a full-page workbench, add `data-workbench` to `<html>`. The appearance
menu switches the document palette by toggling the `dark` class on `<html>`.
Call `workspaceFrame` from the page component's view. Supply the
layout and appearance models, map their messages in the parent, and pass
the report component as a child in `content`. The `toolbar`, `controls` and
`headerActions` slots accept additional Effect UI children.

Use `segmentedControlClasses` from `@dsiem/workbench-ui` to give tabs and radio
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
`@dsiem/workbench-ui/workspace-frame`. Spread
`...frameSubscriptions(onLayout, onTheme)` into the array returned by the
parent component's `subscriptions` function. Pass the same message mappers
as in the view. The subscriptions send parent messages for the sidebar
shortcut, viewport breakpoint changes, and system theme changes.
[Taxi component](../../apps/taxi-workbench/client/src/app/component.ts)

Include `frameCommands` in the component's dependencies and provide
`FrameBrowser.layer({ themeStorageKey: "inventory.theme.v1" })` when you mount
the component in the browser. Choose a stable local storage key for your app.
Use the same key in its pre-render script to apply the saved theme before the
application loads.
[Taxi browser entry point](../../apps/taxi-workbench/client/src/main.ts)
· [Taxi pre-render script](../../apps/taxi-workbench/client/public/theme-init.js)

## Embed Genie chat in a report

Let readers ask about the selection on screen. Pass its schema to
`Assistant.make`. Your server decides which evidence and instructions to
send to Genie. The [Genie client](../genie-client/README.md) shows how to
submit a question and retrieve its answer separately.

```ts
import * as Assistant from "@dsiem/workbench-ui/assistant";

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

## Save and reopen views

Import `* as SavedViews` from `@dsiem/workbench-ui/saved-views`. Use
`SavedViews.makePanel` when readers want to return to a set of filters.
Supply a name, filter schema, an Effect that reads the active filters, and
operations to list, save, pin, and delete views. Use `describe` for a readable
summary and `href` for a link to the filtered report. Render the panel with
`Panel(h, { props: {} })`.

The panel owns search, cursor paging, editing and delete confirmation. Edits,
pins and deletes use the version the user saw. A failed write refreshes the
list and preserves the draft. The user can save a stale edit as a new view or
cancel and open the current version.

New views and copies start private. The editor lets creators share a view
with everyone using the app or make it private again. **Save a copy** creates
an independent draft with the same filters and finding. The server must check
visibility on reads and restrict edits, pins, and deletes to the creator.
Use `SavedViews.byline(h, row)` for the visible badge and creator name in a
custom list. Use `SavedViews.attribution(row)` for its accessible description.

For a custom picker, use `SavedViews.makeSearch` for the infinite query and
`SavedViews.makeWrites` for the draft and versioned writes. Pass both the
same instance name. Give independent workflows names such as `"Personal"`
and `"Team"` so their layers can share a parent. The taxi picker composes
these operations with its own recent views, shortcuts, focus and navigation.
[Picker integration](../../apps/taxi-workbench/client/src/features/saved-views/workflow.ts)

`SavedViews.fromHttpClient` adapts a generated saved-views HTTP group to
`SavedViews.Operations`. It closes each request scope and preserves server
conflict messages. Pass `{ onError, timeout }` to map failures to application
notices and set a request deadline.

## Browse and annotate individual records

Use `RecordExplorer.make` when a reader needs to open a row. Keep the list
small by fetching details on selection. In this example, `load(sort)` reads
the sorted bins and `inspect(bin)` fetches the location. Both return Effects.
The bin name is a stable key. Use an ID if names can change.

```ts
import * as RecordExplorer from "@dsiem/workbench-ui/record-explorer";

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
`comments.post(row, id, body)`. Return a cursor with each page that has older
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
`@dsiem/workbench-ui/record-explorer`. The [Trips page](../../apps/taxi-workbench/client/src/features/trips/page.ts)
shows how to connect them. Give independent explorers distinct names.

- `recordList` streams pages for the current sort. Keep its model in a
  separate field and pass it to `load`, `update`, and `subscriptions`.
  The last page's `hasMoreMatches` tells you whether the preview hit its limit.
- `recordDetail` loads the selected row. Register `detail.query(select)` in
  the component's queries and provide `detail.layer`. Return `undefined`
  from `select` when nothing is selected. Retry with `$.run(detail.refresh(row))`.
- `commentThread` follows the same query pattern. Use `thread.denial(read)`
  to check access before displaying `thread.rows(editorModel, row, read)`.
  If drafts should survive navigation, keep the [editor](../../apps/taxi-workbench/client/src/features/trips/comment-editor.ts)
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
import * as RunPage from "@dsiem/workbench-ui/run-page";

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
`@dsiem/workbench-ui/run-submission` above the routes. Supply `submit`,
`idempotency`, and an optional `onSettled` Effect.
See the [taxi submission commands](../../apps/taxi-workbench/client/src/features/analysis-runs/commands.ts).

### Use run queries in a custom screen

Call `RunLifecycle.make` from the `@dsiem/workbench-ui/run-lifecycle` module when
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
[Taxi queries](../../apps/taxi-workbench/client/src/features/analysis-runs/queries.ts) ·
[Taxi page](../../apps/taxi-workbench/client/src/features/analysis-runs/page.ts)
