import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Child, H } from "./primitives.js";
import { icon } from "./frame/icons.js";
import { formatValue } from "./table-distribution.js";
import { TrackCells } from "./cell-events.js";
import {
  bounds,
  contains,
  copyValue,
  currentRange,
  valueRule,
  type CellColumn,
  type Rule,
  type Selection,
} from "./cell-range.js";
export { CellSelection } from "./cell-range.js";

type Options<M> = {
  readonly selection: Selection | null;
  readonly change: (selection: Selection | null) => M;
  readonly rowCount: number;
  readonly dataset?: object;
  readonly columns: readonly CellColumn[];
  readonly filter: (rule: Rule) => M;
  readonly canFilter: (rule: Rule) => boolean;
  readonly explore?: (field: string) => M;
  readonly columnsPanel?: () => M;
};
type Cell<M> = Html.Element<
  M,
  never,
  Html.EventsOf<"td">,
  HTMLTableCellElement,
  "td"
>;

function contextMenu<M>(
  h: H<M>,
  options: Options<M>,
  menu: NonNullable<Selection["menu"]>,
  count: number,
) {
  const column = options.columns[menu.col]!;
  const item = () => h.button.attr("type", "button").attr("role", "menuitem");
  return h.div
    .class("wb-cell-popup wb-cell-menu")
    .popover("manual", true)
    .attr("role", "menu")
    .attr("aria-label", "Cell actions")
    .children(
      ...(menu.source === "cell" && count > 1
        ? [
            item()
              .attr("data-cell-action", "copy")
              .children("Copy " + count.toLocaleString() + " cells"),
          ]
        : []),
      h.div
        .class("wb-cell-menu-label")
        .children(column.label + " · " + (column.text(menu.row) || "Empty")),
      item().attr("data-cell-action", "value").children("Copy value"),
      column.fields.map((field) => {
        const value = column.value(menu.row, field.id);
        const term =
          value === null
            ? "Empty"
            : formatValue(
                field,
                field.kind === "date" ? value.slice(0, 10) : value,
              );
        return h.div.class("wb-cell-actions").children(
          [true, false].map((include) => {
            const rule = valueRule(field, value, include);
            const enabled = options.canFilter(rule);
            const label =
              (include ? "Include " : "Exclude ") + field.label + " · " + term;
            return item()
              .disabled(!enabled)
              .attr(
                "title",
                enabled
                  ? label
                  : "This rule cannot be added. Check the value or remove another filter.",
              )
              .on("click", options.filter(rule))
              .children(label);
          }),
          ...(options.explore
            ? [
                item()
                  .on("click", options.explore(field.id))
                  .children("Explore " + field.label),
              ]
            : []),
        );
      }),
      ...(options.columnsPanel
        ? [
            item()
              .class("wb-cell-columns")
              .on("click", options.columnsPanel())
              .children("Manage columns"),
          ]
        : []),
    );
}
type Summary = ReturnType<typeof currentRange>;
const measures = [
  ["Sum", "sum"],
  ["Average", "average"],
  ["Min", "min"],
  ["Max", "max"],
] as const;

function details<M>(h: H<M>, summary: Summary, rows: number, label: string) {
  const single = summary.count === 1;
  const title = single ? label + " · source value" : "Selection statistics";
  return h.div
    .class("wb-cell-popup wb-cell-details")
    .popover("manual", true)
    .attr("role", "dialog")
    .attr("aria-label", title)
    .attr("tabindex", "-1")
    .children(
      h.div
        .class("wb-cell-detail-heading")
        .children(
          h.strong.children(title),
          h.button
            .attr("type", "button")
            .class("wb-btn wb-btn-ghost")
            .attr("aria-label", "Close details")
            .attr("data-cell-action", "dismiss")
            .children(icon(h, "x")),
        ),
      ...(single
        ? [h.pre.children(summary.text || "Empty")]
        : [
            h.table.attr("aria-label", title).children(
              h.thead.children(
                h.tr.children(
                  [
                    "Column",
                    "Values",
                    "Empty",
                    ...measures.map(([name]) => name),
                  ].map((name) => h.th.attr("scope", "col").children(name)),
                ),
              ),
              h.tbody.children(
                summary.numbers.map((n) =>
                  h.tr.children(
                    h.th.attr("scope", "row").children(n.label),
                    h.td.children(n.count.toLocaleString()),
                    h.td.children((rows - n.count).toLocaleString()),
                    measures.map(([, key]) => h.td.children(n[key])),
                  ),
                ),
              ),
            ),
          ]),
    );
}

function strip<M>(
  h: H<M>,
  selection: Selection,
  summary: Summary,
  column: CellColumn,
) {
  const button = (action: string, label: string) =>
    h.button
      .attr("type", "button")
      .class("wb-btn wb-btn-ghost")
      .attr("data-cell-action", action)
      .attr("aria-label", label)
      .attr("title", label);
  const { top, bottom, left, right } = bounds(selection);
  const rows = bottom - top + 1;
  const cols = right - left + 1;
  const single = summary.count === 1;
  const active =
    summary.numbers.find((n) => n.id === column.fields[0]?.id) ??
    summary.numbers[0];
  const count = summary.count.toLocaleString();
  const copy = single ? "Copy value" : "Copy " + count + " cells";
  const disclose = (name: string) =>
    button("details", name)
      .attr("aria-haspopup", "dialog")
      .attr(
        "aria-expanded",
        selection.menu?.source === "details" ? "true" : "false",
      );
  return h.div
    .class("wb-cell-strip")
    .attr("role", "group")
    .attr("aria-label", "Cell selection")
    .children(
      h.div
        .class("wb-cell-summary")
        .attr("aria-live", "polite")
        .children(
          ...(single
            ? [
                disclose("Show full " + column.label + " value").children(
                  h.strong.children(column.label),
                  h.span.children(column.text(top) || "Empty"),
                  icon(h, "chevron-down"),
                ),
                h.span
                  .class("wb-cell-hint")
                  .children("Drag or Shift-click to select more"),
              ]
            : [
                h.strong.children(
                  cols === 1
                    ? column.label + " · " + count + " selected"
                    : rows.toLocaleString() +
                        (rows === 1 ? " row" : " rows") +
                        " × " +
                        cols +
                        " columns",
                ),
                ...(active
                  ? [
                      h.div.class("wb-cell-stats").children(
                        ...(cols > 1 ? [h.strong.children(active.label)] : []),
                        ...(active.count < rows
                          ? [
                              h.span.children(
                                active.count.toLocaleString() +
                                  " of " +
                                  rows.toLocaleString() +
                                  " values",
                              ),
                            ]
                          : []),
                        measures.map(([name, key]) =>
                          h.span.children(
                            name + " ",
                            h.b.children(active[key]),
                          ),
                        ),
                      ),
                      disclose("Selection statistics").children(
                        summary.numbers.length > 1
                          ? "Statistics (" + summary.numbers.length + ")"
                          : "Statistics",
                        icon(h, "chevron-down"),
                      ),
                    ]
                  : []),
              ]),
        ),
      h.div.class("wb-cell-tools").children(
        h.span.class("wb-cell-feedback").attr("role", "status"),
        button("copy", copy).children(copy),
        button("extend", "Select range")
          .attr("aria-pressed", selection.extend ? "true" : "false")
          .children(selection.extend ? "Tap last cell" : "Select range"),
        button("menu", "Cell actions")
          .attr("aria-haspopup", "menu")
          .attr(
            "aria-expanded",
            selection.menu?.source === "menu" ? "true" : "false",
          )
          .children("Cell actions", icon(h, "chevron-down")),
        button("clear", "Clear selection").children(icon(h, "x")),
      ),
      ...(selection.menu?.source === "details"
        ? [details(h, summary, rows, column.label)]
        : []),
    );
}
export function cellSelection<M>(h: H<M>, options: Options<M>) {
  const { selection: requested, columns, rowCount } = options;
  const valid = (p: { row: number; col: number }) =>
    p.row < rowCount && p.col < columns.length;
  const selection =
    requested &&
    valid(requested.anchor) &&
    valid(requested.end) &&
    (!requested.menu || valid(requested.menu))
      ? requested
      : null;
  const range = selection ? bounds(selection) : null;
  const instructions =
    "Use arrow keys to move, Shift to extend and Shift+F10 for cell actions";
  const keyboardEntry = h.button
    .attr("type", "button")
    .class("wb-cell-entry")
    .disabled(!rowCount || !columns.length)
    .attr("title", instructions)
    .attr("aria-description", instructions)
    .children("Select table cells");
  function cell(td: Cell<M>, row: number, col: number) {
    const selected = range && contains(range, { row, col });
    return td
      .attr("tabindex", "-1")
      .attr("data-cell-row", String(row))
      .attr("data-cell-col", String(col))
      .attr("data-cell-selected", selected ? "" : undefined)
      .attr("aria-description", selected ? "Selected" : undefined)
      .attr(
        "data-cell-end",
        selection && selection.end.row === row && selection.end.col === col
          ? ""
          : undefined,
      );
  }
  function wrap(children: readonly Child<M>[]): Child<M> {
    const summary = selection
      ? currentRange(options.dataset ?? columns, selection, columns)
      : null;
    const menu = selection?.menu;
    return h.div
      .class("wb-cell-wrap")
      .onMount(
        TrackCells({
          selection,
          rows: rowCount,
          cols: columns.length,
          text: summary?.text ?? "",
          cellText: menu ? copyValue(columns[menu.col]!, menu.row) : "",
        }).pipe(Mount.map(options.change)),
      )
      .children(
        children,
        ...(selection && summary
          ? [strip(h, selection, summary, columns[selection.end.col]!)]
          : []),
        ...(menu && menu.source !== "details" && summary
          ? [contextMenu(h, options, menu, summary.count)]
          : []),
      );
  }
  return { keyboardEntry, cell, wrap };
}
