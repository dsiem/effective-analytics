import { Record, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Select } from "effect/ui/kit";
import { icon } from "./icons.js";
import { fieldFeedback, type FieldFeedback } from "./field-feedback.js";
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
    id: Schema.optional(Schema.String),
    help: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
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
    const feedback = fieldFeedback(h, h.props.id ?? "", h.props);
    return Select(h, {
      props: {
        id: h.props.id,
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
        h.div
          .class(
            "wb-select",
            feedback.content.length > 0 && "wb-select-feedback",
          )
          .children(
            select
              .trigger(h.button.class("wb-input").attr("aria-label", label))
              .attrs(feedback.attrs)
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
            ...feedback.content,
          ),
    });
  },
});

type Options = { key?: string; disabled?: boolean } & (
  | ({ id: string } & FieldFeedback)
  | { id?: undefined; help?: undefined; error?: undefined }
);
export function selectOptions<M, Value extends string = string>(
  h: H<M>,
  label: string,
  value: string,
  choices: readonly (readonly [Value, string])[],
  change: (value: Value) => M | undefined,
  { key = label, disabled = false, id, help, error }: Options = {},
) {
  return Dropdown(h, {
    key,
    props: {
      label,
      id,
      help,
      error,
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
    Record.toEntries<keyof Items & string, string>(items),
    change,
    options,
  );
}
