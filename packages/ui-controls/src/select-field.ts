import { Schema, Struct } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Select } from "effect/ui/kit";
import { icon } from "./icons.js";
import type { H } from "./view.js";

const Message = UiSchema.TaggedEnum({
  Open: {},
  Close: {},
  Pick: { value: Schema.String },
});
const Changed = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });
const Dropdown = Html.component({
  name: "SelectField",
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
        h.div.class("wb-select").children(
          select
            .trigger(h.button.class("wb-input").attr("aria-label", label))
            .children(select.value(h.span), icon(h, "chevron-down")),
          select.positioner(h.div.class("wb-select-positioner")).children(
            select
              .popup(h.div.class("wb-action-menu wb-select-options"))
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

type Options = { key?: string; disabled?: boolean };
export function selectOptions<M, Value extends string = string>(
  h: H<M>,
  label: string,
  value: string,
  choices: readonly (readonly [Value, string])[],
  change: (value: Value) => M | undefined,
  { key = label, disabled = false }: Options = {},
) {
  return Dropdown(h, {
    key,
    props: {
      label,
      value,
      disabled,
      items: choices.map(([value, label]) => ({ value, label })),
    },
    onEmit: {
      Changed: ({ value }) => {
        const selected = choices.find(([id]) => id === value);
        return selected && change(selected[0]);
      },
    },
  });
}

export function selectField<M, Items extends Readonly<Record<string, string>>>(
  h: H<M>,
  label: string,
  value: keyof Items & string,
  items: Items,
  change: (value: keyof Items & string) => M | undefined,
  options: Options = {},
) {
  return selectOptions(
    h,
    label,
    value,
    Struct.keys(items).map((key) => [key, items[key]!]),
    change,
    options,
  );
}
