import type { Child, H } from "@effective-analytics/ui-controls";
import {
  VirtualList,
  VirtualListProps,
  VirtualListEvents,
} from "effect/ui/kit";
import { Html } from "effect/ui/html";
import { TrackTableOverflow } from "./table-overflow.js";

import { Virtualizer } from "effect/ui";
import { Schema } from "effect";

// Focus can arrive before the list mount starts tracking it. Keep that row
// mounted when a page-key request changes the virtual window.
const Focused = Schema.TaggedStruct("Focused", { index: Schema.Natural });
const Blurred = Schema.TaggedStruct("Blurred", {});
const ScrollKey = Schema.TaggedStruct("ScrollKey", {
  key: Schema.Literals(["PageDown", "PageUp", "Home", "End"]),
});
const VirtualTable = Html.component({
  name: "VirtualRecordTable",
  props: VirtualListProps,
  events: VirtualListEvents,
  model: Schema.Struct({
    offset: Schema.Finite,
    height: Schema.Finite,
    focused: Schema.NullOr(Schema.Natural),
    scrollTo: Schema.NullOr(Virtualizer.ScrollTo),
  }),
  message: Schema.Union([Focused, Blurred, ScrollKey, VirtualListEvents]),
  restore: false,
}).make({
  init: () => ({ offset: 0, height: 0, focused: null, scrollTo: null }),
  update: {
    Focused: ($, { index }) =>
      $.evolve({
        focused: index,
        scrollTo: {
          target: Virtualizer.ScrollTarget.Index({ index }),
          align: "nearest",
        },
      }),
    Blurred: ($) => $.evolve({ focused: null }),
    ScrollKey: ($, { key }) => {
      if (key === "Home")
        return $.evolve({
          scrollTo: {
            target: Virtualizer.ScrollTarget.Index({ index: 0 }),
            align: "end",
          },
        });
      if (key === "End")
        return $.evolve({
          scrollTo: { target: Virtualizer.ScrollTarget.End() },
        });
      const { offset, height } = $.model;
      const target = Virtualizer.ScrollTarget.Offset({
        offset: Math.max(0, offset + (key === "PageDown" ? height : -height)),
      });
      return $.evolve({ scrollTo: { target } });
    },
    Scrolled: ($, event) =>
      $.evolve({ offset: event.offset, height: event.height }).emit(event),
  },
  parts: (p, model) =>
    p.child(VirtualList, {
      props: {
        ...p.props,
        trackScroll: true,
        sticky: model.focused === null ? undefined : [model.focused],
        scrollTo: p.props.scrollTo ?? model.scrollTo ?? undefined,
      },
      onEmit: (event) => event,
      parts: (list) => ({
        ...list,
        focusRow: p.part("tr", (row, index: number) =>
          row.on("focusin", Focused.make({ index })),
        ),
        keyboard: p.part("div", (div) =>
          div
            .on("focusout", ({ within }) =>
              within ? undefined : Blurred.make({}),
            )
            .on(
              "keydown",
              ({ key, editable, alt, meta, ctrl, shift }) =>
                !editable &&
                !alt &&
                !meta &&
                !ctrl &&
                !shift &&
                (key === "PageUp" ||
                  key === "PageDown" ||
                  key === "Home" ||
                  key === "End")
                  ? ScrollKey.make({ key })
                  : undefined,
              { preventDefault: true },
            ),
        ),
      }),
    }),
});

type Panel<M> = Html.Element<
  M,
  never,
  Html.EventsOf<"div">,
  HTMLDivElement,
  "div"
>;

type TableCell<M, Tag extends "td" | "th"> = Html.Element<
  M,
  never,
  Html.EventsOf<Tag>,
  HTMLTableCellElement,
  Tag
>;

export interface RecordGridOptions<Message, Row> {
  readonly caption: string;
  readonly ariaSort?: readonly ("ascending" | "descending" | undefined)[];
  readonly header?: (
    th: TableCell<Message, "th">,
    column: number,
    label: Child<Message>,
  ) => Child<Message>;
  readonly cell?: (
    td: TableCell<Message, "td">,
    row: number,
    column: number,
  ) => TableCell<Message, "td">;
  readonly selectionEndRow?: number | undefined;
  readonly headers: readonly Child<Message>[];
  readonly key: (row: Row) => string;
  readonly cells: (row: Row) => readonly Child<Message>[];
  readonly scroll?: "page" | undefined;
  readonly region?: (element: Panel<Message>) => Panel<Message>;
  readonly virtual?: Pick<VirtualListProps, "itemSize" | "measure"> & {
    readonly dataset: string;
    readonly onScroll?: (event: VirtualListEvents) => Message;
  };
  readonly loading?: boolean;
}

export function recordGrid<Message, Row>(
  h: H<Message>,
  rows: readonly Row[],
  options: RecordGridOptions<Message, Row>,
) {
  const { caption, headers, cells, virtual } = options;
  const heading = [
    h.caption.class("wb-visually-hidden").children(caption),
    h.thead.children(
      h.tr.children(
        headers.map((label, index) => {
          const th = h.th
            .attr("scope", "col")
            .attr("aria-sort", options.ariaSort?.[index]);
          return options.header
            ? options.header(th, index, label)
            : th.children(label);
        }),
      ),
    ),
  ];
  const pageScroll = options.scroll === "page";
  const wrapper = h.div.class("wb-table-scroll");
  const region = options.region?.(wrapper) ?? wrapper;
  const viewport = pageScroll
    ? region.class("wb-table-scroll-page").onMount(TrackTableOverflow())
    : region;
  const setSize = options.loading ? -1 : rows.length + 1;
  const columns = (row: Row, index: number) =>
    cells(row).map((cell, col) =>
      (options.cell?.(h.td, index, col) ?? h.td).children(cell),
    );
  if (virtual)
    return VirtualTable(h, {
      key: virtual.dataset,
      props: {
        count: rows.length,
        ...(options.selectionEndRow === undefined
          ? {}
          : {
              scrollTo: {
                target: Virtualizer.ScrollTarget.Index({
                  index: options.selectionEndRow,
                }),
                align: "nearest",
              },
            }),
        itemSize: virtual.itemSize,
        measure: virtual.measure,
        firstPosition: 2,
        setSize,
        initialCount: 16,
      },
      onEmit: { Scrolled: (event) => virtual.onScroll?.(event) },
      view: (list) => {
        const keyboardRegion = list.keyboard(viewport);
        const container = pageScroll
          ? keyboardRegion
          : list.viewport(keyboardRegion);
        return container.children(
          list.table(h.table).children(
            heading,
            list.list(h.tbody).children(
              list.items.map((index) => {
                const row = rows[index]!;
                return list
                  .item({
                    element: list.focusRow(h.tr.key(options.key(row)), index),
                    index,
                  })
                  .children(columns(row, index));
              }),
            ),
          ),
        );
      },
    });
  return viewport.children(
    h.table.attr("aria-rowcount", String(setSize)).children(
      heading,
      h.tbody.children(
        rows.map((row, index) =>
          h.tr
            .key(options.key(row))
            .attr("aria-rowindex", String(index + 2))
            .children(columns(row, index)),
        ),
      ),
    ),
  );
}
