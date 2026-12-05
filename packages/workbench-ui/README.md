# Analytics workspaces for Effect UI

Use `@dsiem/workbench-ui` to render typed rows as a chart, a table, or a set
of metric cards in an Effect UI component. Effect 4.2 includes the UI runtime and kit.

```sh
pnpm add effect@4.2.0
```

Build a local
distribution with `pnpm --filter @dsiem/workbench-ui pack`.

Import the report stylesheet from your browser entry point and put
`data-workbench` on the report container. Use `data-workbench="dark"` for a
dark report. The host page keeps its own color scheme.

```ts
import "@dsiem/workbench-ui/styles.css";
import {
  metricGrid,
  recordTable,
  seriesChart,
  type H,
  type TableColumn,
} from "@dsiem/workbench-ui";

type Bin = { name: string; available: number; target: number };

const binColumns = [
  { header: "Bin", cell: (bin) => bin.name },
  { header: "In stock", cell: (bin) => String(bin.available) },
] satisfies readonly TableColumn<Bin>[];

export function replenishmentReport<Message>(
  h: H<Message>,
  bins: readonly Bin[],
) {
  const shortage = (row: Bin) => Math.max(0, row.target - row.available);
  return h.section.attr("data-workbench", "").children(
    metricGrid(h, bins, [
      {
        label: "Bins below target",
        value: (rows) => String(rows.filter((row) => shortage(row) > 0).length),
        detail: "Current inventory",
      },
    ]),
    seriesChart(h, bins, {
      title: "Restock quantity by bin",
      kind: "bar",
      label: (row) => row.name,
      value: shortage,
    }),
    recordTable(h, bins, {
      caption: "Bin stock levels",
      key: (row) => row.name,
      columns: binColumns,
    }),
  );
}
```

Charts default to `formatInteger` for point tooltips and `formatCompactNumber`
for axis labels. Override them with `formatValue` and `formatTick`.
Supply `"area"` to plot a time series. The table preserves
row order and uses the supplied key to identify each rendered row. Cell
callbacks can return Effect UI children, including links or buttons with your
application's messages. A metric's optional `icon` accepts a rendered child.
Wrap the icon in an element with the `metric-icon` class to use the standard tile.

`card`, `title` and `panelHeader` arrange these report components.

Pass `binColumns` to the `columns` option of `RecordExplorer.make` to use
the same cells in a sortable list with an inspector.

## Compose filters with a report

Use the Tailwind imports in [Compose a workspace](#compose-a-workspace) for
the filter form and its controls. Place the form inside your `data-workbench`
container. This example filters inventory by storage bin.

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

## Load a report with retry

`QueryPage.make` returns a component that renders the page heading and runs the supplied Effect when
the page opens. On failure, the user can retry the same request. The result
schema describes the rows supplied to `content`.

```ts
import { Effect, Layer, Schema } from "effect";
import { BrowserHost } from "effect/ui/html";
import { title } from "@dsiem/workbench-ui";
import * as QueryPage from "@dsiem/workbench-ui/query-page";

const Bins = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    available: Schema.Finite,
    target: Schema.Finite,
  }),
);

const InventoryReport = QueryPage.make({
  name: "InventoryBins",
  result: Bins,
  load: Effect.succeed([{ name: "A1", available: 3, target: 7 }]),
  heading: (h) => [title(h, "Replenishment", "Current stock against target")],
  content: (h, bins) => [replenishmentReport(h, bins)],
});

const root = document.getElementById("root");
if (!root) throw new Error("Missing report container");
Effect.runFork(Layer.launch(BrowserHost.mount(InventoryReport, {}, root)));
```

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

Configure Tailwind CSS 4 in your app build. For Vite, install `tailwindcss`
and `@tailwindcss/vite` as dev dependencies and add `tailwindcss()` to your
Vite plugins. In your CSS entry, import the styles in this order.

```css
@import "tailwindcss";
@import "@dsiem/workbench-ui/styles.css";
@import "@dsiem/workbench-ui/workspace.css";
```

For a full-page workbench, add `data-workbench` to `<html>`. The appearance
menu switches the document palette by toggling the `dark` class on `<html>`.
Call `workspaceFrame` from the page component's view. Supply the
layout and appearance models, map their messages in the parent, and pass
the report component as a child in `content`. The `toolbar`, `controls` and
`headerActions` slots accept additional Effect UI children.

Use `segmentedControlClasses` from `@dsiem/workbench-ui` to give tabs and radio
groups the same appearance. Apply `group` to the list and `option` to each
tab or radio button. For a native radio, apply `option` to the label content
immediately after the input.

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
