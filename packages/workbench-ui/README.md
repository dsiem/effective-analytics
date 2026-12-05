# Analytics workspaces for Effect UI

Use `@dsiem/workbench-ui` to render typed rows as a chart, a table, or a set
of metric cards in an Effect UI component. Effect 4.2 includes the UI runtime and kit.

## Run your first report

In this monorepo, depend on `@dsiem/workbench-ui` via `workspace:*` and install
`effect@4.2.0`. For a separate project, pack both `@dsiem/workbench-core` and
`@dsiem/workbench-ui` and resolve the core dependency to its local tarball.
See [install local packages](#install-local-packages) for the commands.

Import the default stylesheet once. It includes reports, controls and the
workspace frame. The compiled CSS works with or without Tailwind.

In a Vite TypeScript app with the usual `vite/client` types, use this `index.html`. Put `data-workbench` on the element
that owns the theme. For an embedded report, move the attribute from
`html` to the report mount so the host page keeps its own styling.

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

Save the following as `app.ts` and start Vite. The example uses local rows.
Replace `load` with your own request when you are ready to connect data.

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

The optional `wb-report` class centers the report and adds a gutter.
`wb-report-panels` places cards side by side when the report has room.
Omit chart `width` for responsive labels or specify the SVG coordinate width
for a custom layout. Long labels can wrap or shorten. The pointer tooltip and
keyboard inspector retain the full text. Include a table for exact values on
touch screens. [Loading and retry](#load-a-report-with-retry)

Charts default to `formatInteger` for point tooltips and `formatCompactNumber`
for axis labels. Override them with `formatValue` and `formatTick`.
Supply `"area"` to plot a time series. The table preserves
row order and uses the supplied key to identify each rendered row. Cell
callbacks can return Effect UI children, including links or buttons with your
application's messages. A metric's optional `icon` accepts a rendered child.
The default view places it in a `wb-metric-icon` tile.

`card`, `title` and `panelHeader` arrange these report components.

Pass `binColumns` to the `columns` option of `RecordExplorer.make` to use
the same cells in a sortable list with an inspector.

### Install local packages

From the repository root, build the workspace and pack both dependencies.
Copy the two archives to the root of your Vite app.

```sh
pnpm -r run build
pnpm --filter @dsiem/workbench-core pack --out "$PWD/workbench-core.tgz"
pnpm --filter @dsiem/workbench-ui pack --out "$PWD/workbench-ui.tgz"
```

Add this override to the app's `pnpm-workspace.yaml` so the UI package also
resolves the local core archive.

```yaml
overrides:
  "@dsiem/workbench-core": file:./workbench-core.tgz
```

In the app, run `pnpm add effect@4.2.0 ./workbench-core.tgz ./workbench-ui.tgz`.
The [external consumer test](../../test/built/workbench-packages.test.mjs)
checks the quickstart against these archives.

## Choose how much styling to use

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
after `@import "tailwindcss";`. The [taxi app](../../client/src/styles.css)
uses the same order and watches the local stylesheet during development.

### Upgrade from the global styles

1. Add the mount attribute. Existing unmarked markup no longer picks up styles.
2. Keep the `styles.css` import and remove `workspace.css` (now an alias).
   Remove any Tailwind source scanning added only for Workbench.
3. Move theme overrides onto the mount. For example, change `--surface` to
   `--wb-surface`, `--panel-border` to `--wb-panel-border`, `--chart-color`
   to `--wb-chart-color` and `--color-accent` to `--wb-accent`.
4. Update custom selectors and hand-written markup to the namespaced classes
   above. Replace the old `.tabs` and `.tab` styling with the segmented
   control hooks below. Keep app-specific overrides after the package import.
5. Pass metric icons directly. Remove any wrapper that added the old icon tile.

## Compose filters with a report

Place the form inside the same mount as the report. This example filters inventory by storage bin.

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

## Load a report with retry

`QueryPage.make` returns a component that renders the page heading and runs the supplied Effect when
the page opens. On failure, the user can retry the same request. The result
schema describes the rows supplied to `content`.

Replace `load` with a typed HTTP client request and map request failures to
messages for the reader.

The component declares a `Query.Service` for the report and renders its
`AsyncResult`. Give each report query a distinct `name`. To embed it, render
the same component in the parent view. A report named `InventoryBins` registers its query as
`@dsiem/workbench-ui/QueryPage/InventoryBins/Report`. Use the query or command returned by the factory when referring to a workflow from code.

```ts
view: (h) => h.main.children(InventoryReport(h, { props: {} }));
```

A load Effect can require services supplied by the parent. Clicking **Try
again** invalidates the report query. [Embedded report test](test/query-page.test.ts)

## Compose a workspace

Declare page paths and search schemas with `Route.union`. Build links with its route constructors and `print`, and pass the route union to `BrowserRouter.layer`. The taxi app shares path constants with the server. [Workbench routes](../../client/src/app/route.ts)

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
[Taxi component](../../client/src/app/component.ts)

Include `frameCommands` in the component's dependencies and provide
`FrameBrowser.layer({ themeStorageKey: "inventory.theme.v1" })` when you mount
the component in the browser. Choose a stable local storage key for your app.
Use the same key in its pre-render script to apply the saved theme before the
application loads.
[Taxi browser entry point](../../client/src/main.ts)
· [Taxi pre-render script](../../client/public/theme-init.js)

## Embed Genie chat in a report

`Assistant.make` takes the schema of the selection your page wants to discuss. Your API decides which evidence and instructions to send to Genie. Supply separate submission and answer callbacks for Genie turns that can be resumed.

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
The UI stores the receipt and offers **Retry answer** after a failed read. The
retry uses the same receipt. **New conversation** discards it and clears the
conversation. The one-step `ask` callback remains available for APIs that return
an answer in a single operation.

Pass the selection as the assistant's `scope`. Include every filter that
changes the evidence. The assistant compares immutable scopes with Effect's
`Equal.equals`. An equal scope preserves the draft, conversation and pending
work. A changed scope interrupts pending work, checks the new connection and
starts a fresh conversation. This also applies when updating a root assistant's
props.

```ts
view: (h, model) =>
  h.main.children(
    model.selection && Chat(h, { props: { scope: model.selection } }),
  );
```

## Save and reopen views

Import the saved views module once.

```ts
import * as SavedViews from "@dsiem/workbench-ui/saved-views";
```

`SavedViews.makePanel` returns an Effect UI component. Give it an instance
name, the filter schema, an Effect that reads the active filters and the four
operations that list, save, pin and delete views. Its `describe` function
summarizes the stored filters and `href` opens the matching report. Render
the returned panel with `Panel(h, { props: {} })`.

The panel owns search, cursor paging, editing and delete confirmation. Edits,
pins and deletes use the version the user saw. A failed write refreshes the
list and preserves the draft. The user can save a stale edit as a new view or
cancel and open the current version.

For a custom picker, use `SavedViews.makeSearch` for the infinite query and
`SavedViews.makeWrites` for the draft and versioned writes. Pass both the
same instance name. Give independent workflows names such as `"Personal"`
and `"Team"` so their layers can share a parent. The taxi picker composes
these operations with its own recent views, shortcuts, focus and navigation.
[Picker integration](../../client/src/features/saved-views/workflow.ts)

`SavedViews.fromHttpClient` adapts a generated saved-views HTTP group to
`SavedViews.Operations`. It closes each request scope and preserves server
conflict messages. Pass `{ onError, timeout }` to map failures to application
notices and set a request deadline.

## Browse and annotate individual records

Use `RecordExplorer.make` to build a component with a sorted list and inspector. Supply the row and detail
schemas, a nonempty list of sort keys, column formatters, a stable row key,
and two Effects. `load(sort)`
returns the selected records in the requested order. `inspect(row)` fetches the
full record on demand. Capture the current filters when creating these Effects.
Render domain-specific details with `inspector`. Add a `heading`, a
`sortLabel` or an `inspectLabel` when the defaults need more context.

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

For a custom record screen, use `recordList` for progressive results and
`recordDetail` for on-demand detail. Add `commentThread` only when the screen
needs discussion. Each factory is exported from
`@dsiem/workbench-ui/record-explorer`.

```ts
const detail = RecordExplorer.recordDetail({
  name: "Inventory",
  row: BinSummary,
  detail: BinDetail,
  error: Schema.String,
  inspect: (bin) => inventory.lookup(bin.name),
});
const thread = RecordExplorer.commentThread({
  name: "Inventory",
  row: BinSummary,
  key: (bin) => bin.name,
  note: Comment,
  cursor: Schema.String,
  error: Schema.String,
  list: (bin, cursor) => inventory.comments(bin.name, cursor),
  post: (bin, id, body) => inventory.postComment(bin, id, body),
});

const select = ({
  model,
}: {
  model: { selectedRow: Option.Option<typeof BinSummary.Type> };
}) => Option.getOrUndefined(model.selectedRow);

const queries = {
  detail: detail.query(select),
  comments: thread.query(select),
};
```

Pass `queries` to `Html.component` and provide `detail.layer` and `thread.layer` on the page. Each
`query(select)` takes a function returning the selected row or `undefined`.
Use `detail.refresh(row)` or `thread.refresh(row)` with `$.run` to retry a
read. `thread.rows(editorModel, row, read)` combines loaded comments with
confirmed posts, and `thread.denial(read)` identifies a denied read. Use the
thread's `editor.Model`, `editor.Message`, `editor.init`, `editor.update`,
and `editor.layer` to own drafts and posting. Send an edit with the row key
and body, and post with the row snapshot. A retry retains the original ID,
body, and snapshot.

When drafts and pending posts must survive a page remount, keep the editor in a
longer-lived component. Forward edit, post, and read-reconciliation messages
from the page to that owner. Give independent workflows
distinct names so their queries and commands do not collide. A list, detail,
and thread for the same workflow can share a name. Keep the list model in its
own field and pass it to `load`, `update`, and `subscriptions`. When streaming
pages, the final page's `hasMoreMatches` tells the list whether additional
records matched beyond the preview limit.
[Taxi record integration](../../client/src/features/trips/page.ts)

## Submit a run and open its history

Create the page once. Pass the run ID as `selected`, or `null` for history
alone. Keep a counter in the workspace and pass it as `visit`. Increment it
when entering a run, including when returning to the same run after leaving.
Each new visit triggers a fresh status check. Keep the counter stable when
only the filters change. Handle the page's `Accepted` event in the workspace
to open the new run.

Give `summary` the schema for one history row. The page passes those rows to
`historyEntry`. Give `status` the schema returned by `loadStatus` for a selected
ID. Both `phase` and `result` receive that value. If the two reads return the
same shape, pass its schema to both options.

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

Provide `inventory.submissionLayer` on the workspace or at its browser mount.
The page's read Effects and the submission Layer can use services supplied by
the host. The workspace handles `Open` by pushing its run route. Its
submission Layer refreshes history when a submission settles, even if the
original form has closed. [Packed routed application](../../test/built/browser/app.mts)

Give each run page a unique name and choose a key that identifies the input.
The backend must honor the request ID supplied to `submit`. Forms in the
same workspace share a pending request for the same key. The failure policy
receives the original typed error. Return `true` when the server may have
accepted the request and a retry should reuse its ID. Success releases the
key for a deliberate rerun. The workspace retains IDs until it is destroyed.

For a custom form, acquire `RunSubmission.make` from
`@dsiem/workbench-ui/run-submission` in a layer above the routes. Supply
`submit`, `idempotency` and an optional `onSettled` Effect. The returned
operation accepts the input and preserves the submission's typed success
and failure. Its owner keeps the request running if a form stops waiting.
[Taxi analysis integration](../../client/src/features/analysis-runs/commands.ts)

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

A pending observation schedules another status read. A successful ready
observation enables the report. A terminal observation stops polling and
leaves the report closed. Each read can be retried independently for the
current visit. The caller maps transport failures to its own errors. For
example, the taxi client represents an access denial as a status observation
so a later timeout cannot restore previously visible data.

Render `h.queries.status` and `h.queries.report` in your view. For a
selected visit, `lifecycle.retryStatus(visit)` and `lifecycle.retryReport(visit)`
return commands that can be passed directly to `$.run`.
[Taxi queries](../../client/src/features/analysis-runs/queries.ts) ·
[Taxi page](../../client/src/features/analysis-runs/page.ts)
