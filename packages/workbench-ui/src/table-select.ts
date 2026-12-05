import { Schema, Struct } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Select } from "effect/ui/kit";
import { icon } from "./frame/icons.js";
import type { H } from "./primitives.js";

const Message = UiSchema.TaggedEnum({
  Open: {},
  Close: {},
  Pick: { value: Schema.String },
});
const Changed = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });
const Dropdown = Html.component({
  name: "TableSelect",
  restore: false,
  props: Schema.Struct({
    disabled: Schema.Boolean,
    label: Schema.String,
    value: Schema.String,
    items: Schema.Array(
      Schema.Struct({ value: Schema.String, label: Schema.String }),
    ),
  }),
  model: Schema.Boolean,
  message: Message,
  events: Changed,
}).make({
  init: () => false,
  update: {
    Open: () => true,
    Close: () => false,
    Pick: ($, { value }) => $.set(false).emit(Changed.Changed({ value })),
  },
  view: (h, open) => {
    const { label, value, items } = h.props;
    return Select(h, {
      props: {
        open: open && !h.props.disabled,
        disabled: h.props.disabled,
        items,
        value,
        alignItemWithTrigger: false,
        align: "start",
        sideOffset: 5,
        collisionPadding: 8,
        positionMethod: "fixed",
        modal: false,
      },
      onEmit: {
        RequestedOpen: () => Message.Open(),
        RequestedClose: () => Message.Close(),
        Picked: ({ value }) =>
          typeof value === "string" ? Message.Pick({ value }) : undefined,
        Settled: () => undefined,
      },
      view: (select) =>
        h.div.class("wb-tq-select").children(
          select
            .trigger(h.button.class("wb-input").attr("aria-label", label))
            .children(select.value(h.span), icon(h, "chevron-down")),
          select.positioner(h.div.class("wb-tq-positioner")).children(
            select
              .popup(h.div.class("wb-action-menu wb-tq-options-menu"))
              .children(
                items.map(({ value, label }) =>
                  select
                    .item({
                      element: h.div.class("wb-action-menu-option"),
                      value,
                    })
                    .children(
                      select.itemText(h.div).children(label),
                      select
                        .itemIndicator({ element: h.span, value })
                        ?.children(icon(h, "check")),
                    ),
                ),
              ),
          ),
        ),
    });
  },
});

export function tableSelect<M, Items extends Readonly<Record<string, string>>>(
  h: H<M>,
  label: string,
  value: keyof Items & string,
  items: Items,
  change: (value: keyof Items & string) => M | undefined,
  { key = label, disabled = false }: { key?: string; disabled?: boolean } = {},
) {
  return Dropdown(h, {
    key,
    props: {
      label,
      value,
      disabled,
      items: Object.entries(items).map(([value, label]) => ({ value, label })),
    },
    onEmit: {
      Changed: ({ value }) => {
        const selected = Struct.keys(items).find((key) => key === value);
        return selected === undefined ? undefined : change(selected);
      },
    },
  });
}
