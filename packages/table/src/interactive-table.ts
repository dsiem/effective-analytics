import type { Child, H } from "@effective-analytics/ui-controls";
import { Schema } from "effect";
import { recordGrid, type RecordGridOptions } from "./record-grid.js";
import {
  tableControls,
  type TableControlOptions,
  type TableField,
  type TableQuery,
} from "./table-controls.js";
import { Inspector, explorePanel, TableLayout } from "./table-explore.js";
import { GridColumns, defaultColumns, gridColumns } from "./grid-columns.js";
import { CellSelection, cellSelection } from "./cell-selection.js";

export const TableTools = Schema.Struct({
  columns: GridColumns,
  selection: CellSelection,
  inspector: Inspector,
});
type Tools = typeof TableTools.Type;
export const defaultTableTools: Tools = {
  columns: defaultColumns,
  selection: null,
  inspector: null,
};

// A different result order invalidates range coordinates and the index of
// the rule being edited. Keep the open field and the user's column layout.
export function resetTableResult(tools: Tools): Tools {
  return {
    ...tools,
    selection: null,
    inspector: tools.inspector ? { ...tools.inspector, draft: null } : null,
  };
}

type Query = typeof TableQuery.Type;
export interface InteractiveTableColumn<Row> {
  readonly id: string;
  readonly label: string;
  readonly fields: readonly [TableField, ...TableField[]];
  readonly text: (row: Row) => string | null;
  readonly value: (row: Row, field: string) => string | null;
}

export interface InteractiveTableOptions<
  M,
  Row,
> extends TableControlOptions<M> {
  readonly tools: Tools;
  readonly change: (tools: Tools) => M;
  readonly columns: readonly InteractiveTableColumn<Row>[];
  readonly facetValues: (
    field: string,
    otherRules: Query,
  ) => TableField["values"];
  readonly grid: Pick<
    RecordGridOptions<M, Row>,
    "caption" | "key" | "region" | "virtual" | "scroll" | "loading"
  >;
  readonly actions?: {
    readonly label: string;
    readonly cell: (row: Row) => Child<M>;
  };
  readonly remote?: boolean;
  readonly dataset?: object;
  readonly plainHeaders?: boolean;
  readonly compact?: boolean;
  readonly hideEmptyGrid?: boolean;
}

const scope = Object.freeze({ "data-table": "" });

export function interactiveTable<M, Row>(
  h: H<M>,
  rows: readonly Row[],
  options: InteractiveTableOptions<M, Row>,
) {
  const { tools, query, change, actions } = options;
  const columns = gridColumns(h, {
    state: tools.columns,
    columns: options.columns.map(({ id, label }) => ({ id, label })),
    change: (next) => change({ ...tools, columns: next, selection: null }),
  });
  const visible = columns.ids.map((id) =>
    options.columns.find((c) => c.id === id)!,
  );
  const selection =
    tools.selection && tools.selection.end.row < rows.length
      ? tools.selection
      : null;
  const inspect = (inspector: Tools["inspector"]) =>
    change({
      ...tools,
      inspector,
      selection: selection ? { ...selection, menu: null } : null,
    });
  const exploreField = (field: string) =>
    inspect(
      tools.inspector?.field === field
        ? { ...tools.inspector, _tag: "Explore" }
        : { _tag: "Explore", field, draft: null },
    );
  const controls = tableControls(h, {
    ...options,
    ...(tools.inspector ? { exploreField } : {}),
  });
  const panel = explorePanel(h, {
    inspector: options.compact ? null : tools.inspector,
    change: inspect,
    fields: options.fields,
    query,
    columns: columns.panel,
    values: options.facetValues,
    editor: controls.facetEditor,
    remote: !!options.remote,
  });
  const add = (rule: Query["filters"][number]): Query => ({
    ...query,
    filters: [...query.filters, rule],
  });
  const cells = cellSelection(h, {
    selection,
    change: (next) => change({ ...tools, selection: next }),
    dataset: options.dataset ?? rows,
    rowCount: rows.length,
    columns: visible.map((column) => ({
      id: column.id,
      label: column.label,
      fields: column.fields,
      value: (i: number, id: string) => column.value(rows[i]!, id),
      text: (i: number) => column.text(rows[i]!) ?? "",
    })),
    canFilter: (rule) =>
      query.filters.length < (options.maxFilters ?? Infinity) &&
      !options.validate?.(add(rule)),
    filter: (rule) => options.apply(add(rule)),
    ...(options.compact
      ? {}
      : {
          explore: exploreField,
          columnsPanel: () =>
            inspect({
              _tag: "Columns",
              field: tools.inspector?.field ?? null,
              draft: tools.inspector?.draft ?? null,
            }),
        }),
  });
  const align = (column: InteractiveTableColumn<Row>, content: Child<M>) =>
    column.fields[0].kind === "number"
      ? h.span.class("wb-result-number").children(content)
      : content;
  const grid = () =>
    recordGrid(h, rows, {
      ...options.grid,
      selectionEndRow: selection?.end.row,
      headers: [
        ...visible.map((c) =>
          align(
            c,
            options.plainHeaders
              ? c.label
              : controls.header(c.fields[0].id, c.label, options.compact),
          ),
        ),
        ...(actions ? [actions.label] : []),
      ],
      ariaSort: visible.map((c) => controls.ariaSort(c.fields[0].id)),
      header: (th, i, label) =>
        i < visible.length ? columns.header(th, i, label) : th.children(label),
      cell: (td, row, col) =>
        col < visible.length ? cells.cell(columns.cell(td, col), row, col) : td,
      cells: (row) => [
        ...visible.map((c) =>
          align(
            c,
            c.text(row) ??
              h.span.class("wb-muted").attr("title", "Empty").children("—"),
          ),
        ),
        ...(actions ? [actions.cell(row)] : []),
      ],
    });
  const table = columns.wrap([
    ...(options.grid.scroll === "page" && rows.length
      ? [
          h.p
            .class("wb-table-scroll-hint")
            .children("Scroll horizontally to see all columns."),
        ]
      : []),
    ...(!rows.length && options.hideEmptyGrid ? [] : [grid()]),
  ]);
  return {
    scope,
    buttons: h.div
      .class("wb-table-tools")
      .children(
        controls.buttons,
        panel.button,
        ...(rows.length ? [cells.keyboardEntry] : []),
      ),
    panel: controls.panel,
    body: (extra: readonly Child<M>[] = []) =>
      cells.wrap([
        ...(options.compact && rows.length ? [cells.keyboardEntry] : []),
        h.div
          .key("table-workspace")
          .class("wb-table-layout")
          .onMount(TableLayout())
          .children(
            ...(panel.panel ? [panel.panel] : []),
            h.div
              .key("table-main")
              .class("wb-table-main")
              .children(table, extra),
          ),
      ]),
  };
}
