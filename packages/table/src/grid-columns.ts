import { icon, type Child, type H } from "@effective-analytics/ui-controls";
import { Schema } from "effect";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  ManageColumns,
  clampWidth,
  minWidth,
  maxWidth,
} from "./grid-column-layout.js";

export const GridColumns = Schema.Struct({
  order: Schema.Array(Schema.String),
  hidden: Schema.Array(Schema.String),
  pinned: Schema.Array(Schema.String),
  widths: Schema.Record(Schema.String, Schema.Int),
});
type State = typeof GridColumns.Type;
export const defaultColumns: State = {
  order: [],
  hidden: [],
  pinned: [],
  widths: {},
};
type Column = { readonly id: string; readonly label: string };
type Cell<M, K extends "th" | "td"> = Html.Element<
  M,
  never,
  Html.EventsOf<K>,
  HTMLTableCellElement,
  K
>;

// Pins form a leading group. Keep the underlying order so unpinning restores
// the column's place instead of dropping it at the end.
export function columnOrder<C extends Column>(
  columns: readonly C[],
  state: State,
) {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const order = Array.from(new Set([...state.order, ...byId.keys()]))
    .map((id) => byId.get(id))
    .filter((column) => column !== undefined);
  const pinned = (id: string) => state.pinned.includes(id);
  const grouped = [
    ...order.filter(({ id }) => pinned(id)),
    ...order.filter(({ id }) => !pinned(id)),
  ];
  const shown = grouped.filter(({ id }) => !state.hidden.includes(id));
  const visible = shown.length ? shown : grouped.slice(0, 1);

  function move(id: string, delta: -1 | 1) {
    const index = grouped.findIndex((column) => column.id === id);
    const other = grouped[index + delta];
    if (index < 0 || !other || pinned(other.id) !== pinned(id))
      return undefined;
    return {
      ...state,
      order: order.map((column) => {
        if (column.id === id) return other.id;
        return column.id === other.id ? id : column.id;
      }),
    };
  }
  return { grouped, visible, pinned, move };
}

const toggle = (ids: readonly string[], id: string) =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];

export function gridColumns<M, C extends Column>(
  h: H<M>,
  options: {
    state: State;
    change: (state: State) => M;
    columns: readonly C[];
  },
) {
  const { state, change, columns } = options;
  const { grouped, visible, pinned, move } = columnOrder(columns, state);
  const custom = !!(
    state.order.length ||
    state.pinned.length ||
    state.hidden.length ||
    Object.keys(state.widths).length
  );
  function width(id: string) {
    return Object.hasOwn(state.widths, id) ? state.widths[id] : undefined;
  }
  function resize(id: string, value: number | null) {
    const widths = { ...state.widths };
    if (value === null) delete widths[id];
    else widths[id] = value;
    return change({ ...state, widths });
  }
  function panelButton(
    name: string,
    shape: "arrow-up" | "pin",
    next: State | undefined,
  ) {
    return h.button
      .attr("type", "button")
      .attr("aria-label", name)
      .attr("title", name)
      .disabled(!next)
      .on("click", () => (next ? change(next) : undefined))
      .children(icon(h, shape));
  }
  const panel = h.div.class("wb-column-settings").children(
    h.div
      .class("wb-column-summary")
      .children(
        h.span.children(visible.length + " of " + grouped.length + " visible"),
        h.button
          .attr("type", "button")
          .disabled(!custom)
          .on("click", change(defaultColumns))
          .children("Reset columns"),
      ),
    grouped.map((column) => {
      const shown = visible.includes(column);
      const { id, label: name } = column;
      return h.div
        .key(id)
        .class("wb-column-option")
        .children(
          h.label.children(
            h.input
              .attr("type", "checkbox")
              .attr("aria-label", "Show " + name)
              .checked(shown)
              .disabled(shown && visible.length === 1)
              .on(
                "change",
                change({
                  ...state,
                  hidden: toggle(state.hidden, id),
                  pinned: state.pinned.filter((other) => other !== id),
                }),
              ),
            h.span.children(name),
          ),
          panelButton(
            (pinned(id) ? "Unpin " : "Pin ") + name,
            "pin",
            shown ? { ...state, pinned: toggle(state.pinned, id) } : undefined,
          ).attr("aria-pressed", pinned(id) ? "true" : "false"),
          panelButton("Move " + name + " up", "arrow-up", move(id, -1)),
          panelButton("Move " + name + " down", "arrow-up", move(id, 1)).class(
            "wb-column-down",
          ),
        );
    }),
    ...(state.pinned.length
      ? [
          h.small.children(
            "Pinned columns stay on the left when there is room.",
          ),
        ]
      : []),
    h.details.key("column-widths").children(
      h.summary.children("Column widths"),
      h.small.children(
        "Drag a header edge or enter pixels (" +
          minWidth +
          "–" +
          maxWidth +
          "). Clear a width to fit automatically.",
      ),
      h.div.children(
        visible.map(({ id, label }) =>
          h.label
            .key(id)
            .class("wb-column-width")
            .children(
              h.span.children(label),
              h.input
                .class("wb-input")
                .attr("aria-label", label + " width in pixels")
                .attr("type", "number")
                .attr("min", String(minWidth))
                .attr("max", String(maxWidth))
                .attr("placeholder", "Auto")
                .value(String(width(id) ?? ""))
                // Keep partial input (e.g. the first digit of 135) across renders.
                .on("input", (e) =>
                  resize(
                    id,
                    e.value
                      ? Math.min(maxWidth, Math.round(Number(e.value)))
                      : null,
                  ),
                )
                .on("change", (e) =>
                  resize(id, e.value ? clampWidth(Number(e.value)) : null),
                ),
            ),
        ),
      ),
    ),
  );
  function decorate<K extends "th" | "td">(
    cell: Cell<M, K>,
    index: number,
    id: string,
  ) {
    const fixed = width(id);
    return cell
      .attr("data-field", id)
      .attr("data-sized", fixed === undefined ? undefined : "")
      .attr("data-pinned", pinned(id) ? "" : undefined)
      .style({
        "--wb-column-size":
          fixed === undefined
            ? `var(--wb-drag-${index})`
            : `var(--wb-drag-${index}, ${clampWidth(fixed)}px)`,
        "--wb-column-left": pinned(id)
          ? `var(--wb-pin-${index}, auto)`
          : undefined,
        "--wb-column-layer": pinned(id)
          ? `var(--wb-pin-layer-${index})`
          : undefined,
      });
  }
  return {
    visible,
    panel,
    wrap: (children: readonly Child<M>[]) =>
      h.div
        .class("wb-grid-columns")
        .attr("data-custom", custom ? "" : undefined)
        .attr(
          "data-fixed",
          visible.length && visible.every(({ id }) => width(id) !== undefined)
            ? ""
            : undefined,
        )
        .onMount(
          ManageColumns().pipe(Mount.map(({ id, width }) => resize(id, width))),
        )
        .children(children),
    header: (th: Cell<M, "th">, index: number, content: Child<M>) => {
      const column = visible[index];
      if (!column) return th.children(content);
      return decorate(th, index, column.id).children(
        content,
        h.span
          .class("wb-column-grip")
          .attr("aria-hidden", "true")
          .attr(
            "title",
            "Drag to resize " +
              column.label +
              " · Double-click for automatic width",
          ),
      );
    },
    cell: (td: Cell<M, "td">, index: number) => {
      const column = visible[index];
      return column ? decorate(td, index, column.id) : td;
    },
  };
}
