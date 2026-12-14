# Interactive tables for Effect UI

Use `@effective-analytics/table` to filter and sort data, inspect column distributions,
reorder or pin columns, and select ranges for copying or numeric summaries.
It works with Effect UI and includes a scoped stylesheet.

## Display rows already in the browser

Import `@effective-analytics/table/styles.css` and put `data-analytics-ui` on the container
that holds the table. Call `localTable` inside an Effect UI view.

```ts
import { localTable } from "@effective-analytics/table";
import "@effective-analytics/table/styles.css";

localTable(h, {
  caption: "Daily energy output",
  columns: [
    { name: "Roof", kind: "text" },
    { name: "Energy (kWh)", kind: "number" },
  ],
  rows: [
    ["Library", "86"],
    ["Market", null],
  ],
});
```

Pass strings for cell values and `null` for missing values. Use `text`,
`number`, or `date` as the column kind to control comparisons and available
filters. Set `truncated` to flag a partial result. Change the optional `key`
when you replace the result and want to reset the controls.

The [solar readings playground](../../apps/table-playground/) shows a complete
browser mount.

## Link typed rows to a detail page

Pass the original rows with a `cells` function and an optional `link`. The
table keeps each anchor with its source row through sorting and filtering.
Return `null` to omit the link on a particular row.

```ts
localTable(h, {
  caption: "Orders",
  columns: [{ name: "Region", kind: "text" }],
  rows: orders,
  cells: (row) => [row.region],
  link: (row) => ({
    label: "Order " + row.id,
    href: AppRoute.Order.href({ search: { ...filters, id: String(row.id) } }),
  }),
});
```

Use a trusted destination such as an Effect Route constructor. Keep the
identifier independent of display order.

## Connect your own queries

Use `interactiveTable` for typed rows, streamed previews, or server queries.
Declare each column’s `fields`, raw `value` and displayed `text`. The table derives
filter and sort controls from those fields, including fields in hidden columns.
Pass the committed `TableQuery` as `query`.
Keep the nullable `TableDraft` in the host and initialize `TableTools` with
`defaultTableTools`.

Render `buttons`, `panel`, and `body()` inside a common container and apply
`controls.scope` to it with `.attrs(controls.scope)`. This gives the toolbar and
grid a shared scope for keyboard selection and focus restoration.

Handle `edit` separately from `apply`. Validate the query against your allowed
fields and operations before executing it. `facetValues` receives the other
enabled rules for the current field. Call `resetTableResult` after a change to
the result order to clear the selection and retain the column layout.

The [Trips view](../../apps/taxi-workbench/client/src/features/trips/view.ts)
shows a controlled table with virtual scrolling and warehouse queries.

## Render a grid with custom cells

Use `recordGrid` when you supply the headers, cell contents, and row keys.

```ts
import { recordGrid } from "@effective-analytics/table";

recordGrid(h, readings, {
  caption: "Energy readings",
  key: (row) => row.id,
  headers: ["Roof", "Energy"],
  cells: (row) => [row.roof, h.strong.children(row.energy)],
});
```

## Style the table

The default stylesheet includes the shared calendar and form controls. A scoped
mount defaults to light. Use `data-analytics-ui="dark"` or `"light"` to choose a
palette and set custom properties such as `--wb-surface` and `--wb-accent` on
the container. Use `@effective-analytics/table/structure.css` if you provide your own visual
styles. For a table with page scrolling, set `--wb-table-header-offset` to the
height of your sticky header.

## Install from a local build

In this workspace, declare `@effective-analytics/table` as a `workspace:*` dependency and
install `effect@4.2.1`. To try the packages from a separate app, build and pack
them from this repository.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/table... run build
pnpm --filter @effective-analytics/ui-controls pack --out "$PWD/ui-controls.tgz"
pnpm --filter @effective-analytics/table pack --out "$PWD/table.tgz"
```

Copy the archives to the app. In the app's `pnpm-workspace.yaml`, resolve the
shared controls dependency from its archive.

```yaml
overrides:
  "@effective-analytics/ui-controls": file:./ui-controls.tgz
```

Run `pnpm add effect@4.2.1 ./table.tgz` in the app. The table owns the row
presentation contract, and your app owns transport validation. The shared
controls package gives apps and tables one calendar, select, and theme
implementation.
