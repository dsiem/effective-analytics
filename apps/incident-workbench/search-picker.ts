import { icon } from "@dsiem/ui-controls";
import type { H } from "@dsiem/workbench-ui";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Combobox, makeComboboxFilter } from "effect/ui/kit";
import { ownerBadge } from "./ui";

const Menu = UiSchema.TaggedEnum({
  Search: { query: Schema.NullOr(Schema.String) },
  Pick: { value: Schema.String },
});
const Events = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });

const Category = Schema.Literals([
  "assignees",
  "responders",
  "devices",
  "rules",
  "incidents",
  "versions",
  "reference metrics",
  "families",
  "fields",
  "pins",
  "comments",
]);
const Picker = Html.component({
  name: "SearchPicker",
  restore: false,
  props: Schema.Struct({
    label: Schema.String,
    search: Category,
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
    const { label, value, items, disabled, search: category } = h.props;
    const people = category === "assignees" || category === "responders";
    const current = items.find((item) => item.value === value)?.label;
    const text = query?.trim() ?? "";
    const filter = makeComboboxFilter();
    return Combobox(h, {
      props: {
        open: query !== null && !disabled,
        inputValue: query ?? "",
        ...(category === "rules" && text
          ? {
              filteredItems: items.filter(
                (item) =>
                  filter.contains(item.label, text) ||
                  filter.contains(item.value, text),
              ),
            }
          : {}),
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
            "aria-label": "Search " + category,
            placeholder:
              category === "rules"
                ? "Search by rule name or ID…"
                : category === "incidents"
                  ? "Search by incident title or ID…"
                  : "Search " + category + "…",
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
                    people && value !== "*" ? ownerBadge(h, value) : label,
                    box
                      .itemIndicator({ element: h.span, value })
                      ?.children(icon(h, "check")),
                  ),
              );
        const popup = box
          .popup(
            h.div
              .class("wb-action-menu wb-select-options iw-picker-menu")
              .attr("aria-label", "Choose from " + category),
          )
          .children(
            search,
            box
              .empty(h.div.class("iw-picker-empty"))
              .children("No matching " + category),
            box.list(h.div.attr("aria-label", category)).children(results),
          );
        return h.div
          .class("wb-select iw-picker")
          .children(
            trigger.children(box.value(h.span), icon(h, "chevron-down")),
            box.positioner(h.div.class("wb-select-positioner")).children(popup),
          );
      },
    });
  },
});

export function searchSelect<M>(
  h: H<M>,
  label: string,
  value: string,
  choices: readonly (readonly [string, string])[],
  change: (value: string) => M,
  {
    search,
    key = label,
    disabled = false,
  }: {
    search: typeof Category.Type;
    key?: string;
    disabled?: boolean;
  },
) {
  return Picker(h, {
    key,
    props: {
      label,
      value,
      search,
      disabled,

      items: choices.map(([value, label]) => ({ value, label })),
    },
    onEmit: { Changed: ({ value }) => change(value) },
  });
}
