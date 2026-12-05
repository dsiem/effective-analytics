import { Schema } from "effect";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";
import { icon } from "./frame/icons.js";
import type { Child, H } from "./primitives.js";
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
export function columnOrder(columns: readonly Column[], state: State) {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const order = [...new Set([...state.order, ...byId.keys()])].filter((id) =>
    byId.has(id),
  );
  const pinned = (id: string) => state.pinned.includes(id);
  const grouped = [
    ...order.filter(pinned),
    ...order.filter((id) => !pinned(id)),
  ];
  const visible = grouped.filter((id) => !state.hidden.includes(id));
  function move(id: string, delta: -1 | 1) {
    const other = grouped[grouped.indexOf(id) + delta];
    if (other === undefined || pinned(other) !== pinned(id)) return undefined;
    return {
      ...state,
      order: order
        .with(order.indexOf(id), other)
        .with(order.indexOf(other), id),
    };
  }
  return {
    grouped,
    ids: visible.length ? visible : grouped.slice(0, 1),
    pinned,
    move,
    label: (id: string) => byId.get(id)!.label,
  };
}

const toggle = (ids: readonly string[], id: string) =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];

export function gridColumns<M>(
  h: H<M>,
  options: {
    state: State;
    change: (state: State) => M;
    columns: readonly Column[];
  },
) {
  const { state, change, columns } = options;
  const { grouped, ids, pinned, move, label } = columnOrder(columns, state);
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
        h.span.children(ids.length + " of " + grouped.length + " visible"),
        h.button
          .attr("type", "button")
          .disabled(!custom)
          .on("click", change(defaultColumns))
          .children("Reset columns"),
      ),
    grouped.map((id) => {
      const shown = ids.includes(id);
      const name = label(id);
      return h.div
        .key(id)
        .class("wb-column-option")
        .children(
          h.label.children(
            h.input
              .attr("type", "checkbox")
              .attr("aria-label", "Show " + name)
              .checked(shown)
              .disabled(shown && ids.length === 1)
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
        ids.map((id) =>
          h.label
            .key(id)
            .class("wb-column-width")
            .children(
              h.span.children(label(id)),
              h.input
                .class("wb-input")
                .attr("aria-label", label(id) + " width in pixels")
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
  function decorate<K extends "th" | "td">(cell: Cell<M, K>, index: number) {
    const id = ids[index]!;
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
    ids,
    panel,
    wrap: (children: readonly Child<M>[]) =>
      h.div
        .class("wb-grid-columns")
        .attr("data-custom", custom ? "" : undefined)
        .attr(
          "data-fixed",
          ids.length && ids.every((id) => width(id) !== undefined)
            ? ""
            : undefined,
        )
        .onMount(
          ManageColumns().pipe(Mount.map(({ id, width }) => resize(id, width))),
        )
        .children(children),
    header: (th: Cell<M, "th">, index: number, content: Child<M>) =>
      decorate(th, index).children(
        content,
        h.span
          .class("wb-column-grip")
          .attr("aria-hidden", "true")
          .attr(
            "title",
            "Drag to resize " +
              label(ids[index]!) +
              " · Double-click for automatic width",
          ),
      ),
    cell: (td: Cell<M, "td">, index: number) => decorate(td, index),
  };
}
