# Analytics workspaces for Effect UI

Use `@dsiem/workbench-ui` to render typed rows as a chart, a table, or a set
of metric cards in an Effect UI component. Install the tested preview pair together. Both previews report version `0.0.0`, so the commit URLs identify the compatible artifacts.

```sh
pnpm add effect@4.1.6 '@effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@1b89db4' '@effect/ui-kit@https://pkg.pr.new/Effect-TS/ui/@effect/ui-kit@1b89db4'
```

Build a local
distribution with `pnpm --filter @dsiem/workbench-ui pack`.

Import the stylesheet once from the browser entry point. Its CSS includes
default colors, responsive metric layout, chart axes and scrollable tables.
An app can set CSS custom properties such as `--chart-color`, `--surface`,
`--border` and `--muted` on a report's ancestor.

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
  return h.section.children(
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

For formatted charts, pass `formatValue` for point tooltips and `formatTick`
for axis labels. Supply `"area"` to plot a time series. The table preserves
row order and uses the supplied key to identify each rendered row. Cell
callbacks can return Effect UI children, including links or buttons with your
application's messages. A metric's optional `icon` accepts a rendered child.

`card`, `title` and `panelHeader` arrange these report components.

Pass `binColumns` to the `columns` option of `createRecordExplorer` to use
the same cells in a sortable list with an inspector.

## Compose filters with a report

Import `@dsiem/workbench-ui/workspace.css` after the report stylesheet for
form and button styles. The filter panel renders your fields and submits a
message to your page. This example filters inventory by storage bin.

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

## Load a report with retry

`createQueryPage` returns a component that renders the page heading and runs the supplied Effect when
the page opens. On failure, the user can retry the same request. The result
schema describes the rows supplied to `content`.

```ts
import { Effect, Layer, Schema } from "effect";
import { BrowserHost } from "@effect/ui/html";
import { title } from "@dsiem/workbench-ui";
import { createQueryPage } from "@dsiem/workbench-ui/query-page";

const Bins = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    available: Schema.Finite,
    target: Schema.Finite,
  }),
);

const InventoryReport = createQueryPage({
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
the same component in the parent view.

```ts
view: (h) => h.main.children(InventoryReport(h, { props: {} }));
```

A load Effect can require services supplied by the parent. Clicking **Try
again** invalidates the report query. [Embedded report test](test/query-page.test.ts)

## Compose a workspace

Declare page paths and search schemas with `Route.union`. Build links with its route constructors and `print`, and pass the route union to `BrowserRouter.layer`. The taxi app shares path constants with the server. [Workbench routes](../../client/src/app/route.ts)

To use the taxi workbench's responsive sidebar, breadcrumb and appearance
menu, import `tailwindcss`, `@dsiem/workbench-ui/styles.css` and
`@dsiem/workbench-ui/workspace.css` in that order in your Tailwind CSS 4
entry. Call `workspaceFrame` from the page component's view. Supply the
layout and appearance models, map their messages in the parent, and pass
the report component as a child in `content`. The `toolbar`, `controls` and
`headerActions` slots accept additional Effect UI children.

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
`FrameBrowser.layer` when you mount the component in the browser.
[Taxi browser entry point](../../client/src/main.ts)

## Embed Genie chat in a report

`createAssistant` takes the schema of the selection your page wants to discuss. Your API decides which evidence and instructions to send to Genie. Supply separate submission and answer callbacks for Genie turns that can be resumed.

```ts
import { createAssistant } from "@dsiem/workbench-ui/assistant";

const Chat = createAssistant({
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

Render the assistant with a key that identifies all the evidence in its
scope. Keeping the same key preserves the draft and follow-up token.
Changing the key starts a new conversation and interrupts the previous
component's work. When the selection is empty, omit the child.

```ts
view: (h, model) =>
  h.main.children(
    model.selection &&
      Chat(h, {
        key: model.selection.station,
        props: { scope: model.selection },
      }),
  );
```

This example assumes the station identifies the entire selection. Include
the applied filters in the key if they change the evidence.
A standalone page can render the same child beneath its own heading.

## Save and reopen findings

`makeFindingsFeature` from `@dsiem/workbench-ui/findings` returns an Effect UI
component. Render it with `Findings(h, { props: {} })`, or mount it with
`BrowserHost.mount(Findings, {}, element)`. Supply the
app's unique feature name, its filter schema, an Effect that reads the active filters, and four
operations for listing, saving, pinning and deleting findings. `describe`
summarizes the stored filters and `href` opens the matching report.

The component owns search, cursor paging, a draft editor and confirmation
before deletion. Edits, pins and deletes use the version the user saw. If a
write fails, the component refreshes the list and keeps an editor's draft
available. The user can save a stale edit as a new finding or cancel and
open the current version.

For a custom picker, declare the infinite query from `findingSearchQuery` and compose it with `createFindingWrites`.
The first owns typed search, cursor paging, and cancellation. The second owns
the draft, confirmed deletion, and version sent with each change. The taxi
picker uses both and handles its own recent views, shortcuts, focus and
navigation. [Picker integration](../../client/src/features/saved-views/workflow.ts)

Pass a generated saved-views HTTP group to `findingsClient` to bind all four
operations. It closes each request scope and preserves server conflict
messages. An app can supply `{ onError, timeout }` to map failures to its
own permission notices and set its request deadline.

## Browse and annotate individual records

Import `createRecordExplorer` from `@dsiem/workbench-ui/record-explorer` to
build a component with a sorted list and inspector. Supply the row and detail
schemas, a nonempty list of sort keys, column formatters, a stable row key,
and two Effects. `load(sort)`
returns the selected records in the requested order. `inspect(row)` fetches the
full record on demand. Capture the current filters when creating these Effects.
Render domain-specific details with `inspector`. Add a `heading`, a
`sortLabel` or an `inspectLabel` when the defaults need more context.

```ts
const stock = createRecordExplorer({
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

For a discussion thread, supply `comments.list(row, cursor)` and
`comments.post(row, id, body)`. Return a cursor with each page that has older
comments. Persist the supplied posting ID to support retries after an uncertain
response. The explorer retains drafts by row while the page is mounted.

Render the returned component with `stock(h, { props: {} })`.
Its list subscription streams batches for the current sort. Selecting a row
enables its detail and comment queries. The virtual list measures rows of
different heights. Set `fixedRowHeight` in CSS pixels when every row has
the same height. Cells clip content to that height.

For a custom record screen, use `recordList` for progressive results and
`recordInspector` for detail and discussion. The list consumes a scoped stream.
The inspector exposes a row-keyed detail query and an infinite query for comments.
The owning component declares those queries and provides their Layers. Drafts
and submission IDs belong to the editing workflow, so a failed post can be
retried on the same row. Give each explorer a unique name for its cache entries.
[Taxi record integration](../../client/src/features/trips/page.ts)

## Submit an analysis and open its history

`createRunPage` from `@dsiem/workbench-ui/run-page` returns a component with a typed form, recent
run links and a selected report. Give each run page a unique `name`. Supply the draft, history row and report
schemas, plus functions for loading the list, opening the selected run and
submitting a draft. A submission returns the URL of its report. Retrying an
unchanged draft after a failed response uses the same request ID. On success,
the form clears that ID before opening the report URL. A fragment URL keeps
the form on screen, ready to submit another run. Field labels and report
contents belong to the consuming application.
