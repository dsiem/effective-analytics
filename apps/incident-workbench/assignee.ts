import { icon } from "@dsiem/ui-controls";
import type { H } from "@dsiem/workbench-ui";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Combobox } from "effect/ui/kit";
import { owners, type Incident } from "./domain";
import { ownerBadge } from "./ui";

const Menu = UiSchema.TaggedEnum({
  Search: { query: Schema.NullOr(Schema.String) },
  Pick: { value: Schema.String },
});
const Events = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });

const Picker = Html.component({
  name: "AssigneePicker",
  restore: false,
  props: Schema.Struct({
    label: Schema.String,
    value: Schema.String,
    disabled: Schema.Boolean,
    items: Schema.Array(
      Schema.Struct({ value: Schema.String, label: Schema.String }),
    ),
  }),
  model: Schema.NullOr(Schema.String),
  message: Menu,
  events: Events,
}).make({
  init: () => null,
  update: {
    Search: (_, { query }) => query,
    Pick: ($, { value }) => $.set(null).emit(Events.Changed({ value })),
  },
  view: (h, query) => {
    const { label, value, items, disabled } = h.props;
    const current = items.find((item) => item.value === value)?.label;
    return Combobox(h, {
      props: {
        open: query !== null,
        inputValue: query ?? "",
        inputInPopup: true,
        autoHighlight: true,
        items,
        value,
        disabled,
        align: "start",
        sideOffset: 5,
        collisionPadding: 8,
        positionMethod: "fixed",
      },
      onEmit: {
        RequestedOpen: () => Menu.Search({ query: "" }),
        RequestedClose: () => Menu.Search({ query: null }),
        RequestedInputValue: ({ inputValue, reason }) =>
          reason === "input-change"
            ? Menu.Search({ query: inputValue })
            : undefined,
        Picked: ({ value, reason }) =>
          reason === "item-press" && typeof value === "string"
            ? Menu.Pick({ value })
            : undefined,
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      view: (box) => {
        const trigger = box.trigger(
          h.button
            .class("wb-input")
            .attrs({ "aria-label": label, title: current }),
        );
        const search = box.input(
          h.input.class("wb-input").attrs({
            "aria-label": "Search assignees",
            placeholder: "Search assignees…",
            autocomplete: "off",
          }),
        );
        const results =
          query === null
            ? []
            : box.items.map(({ value, label }) =>
                box
                  .item({
                    element: h.div.class("wb-action-menu-option"),
                    value,
                  })
                  .children(
                    value === "*" ? label : ownerBadge(h, value),
                    box
                      .itemIndicator({ element: h.span, value })
                      ?.children(icon(h, "check")),
                  ),
              );
        const popup = box
          .popup(
            h.div
              .class("wb-action-menu wb-select-options iw-people")
              .attr("aria-label", "Choose an assignee"),
          )
          .children(
            search,
            box
              .empty(h.div.class("iw-no-people"))
              .children("No matching assignees"),
            box.list(h.div.attr("aria-label", "Assignees")).children(results),
          );
        return h.div
          .class("wb-select iw-assignee-picker")
          .children(
            trigger.children(box.value(h.span), icon(h, "chevron-down")),
            box.positioner(h.div.class("wb-select-positioner")).children(popup),
          );
      },
    });
  },
});

export function assignee<M>(
  h: H<M>,
  incidents: readonly Incident[],
  label: string,
  value: string,
  change: (value: string) => M,
  {
    fallback,
    disabled = false,
  }: {
    fallback?: "All assignees" | "Keep current" | undefined;
    disabled?: boolean;
  } = {},
) {
  const names = new Set([...owners, ...incidents.map((i) => i.owner), value]);
  names.delete("");
  names.delete("*");
  const items = [
    ...(fallback ? [{ value: "*", label: fallback }] : []),
    { value: "", label: "Unassigned" },
    ...Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name })),
  ];
  return Picker(h, {
    key: label,
    props: { label, value, items, disabled },
    onEmit: { Changed: ({ value }) => change(value) },
  });
}
