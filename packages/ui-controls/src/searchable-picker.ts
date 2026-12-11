import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Combobox } from "effect/ui/kit";
import { fieldFeedback, type FieldFeedback } from "./field-feedback.js";
import { icon } from "./icons.js";
import type { H } from "./view.js";

const Option = Schema.Struct({ value: Schema.String, label: Schema.String });
export type PickerOption = typeof Option.Type;
const Results = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("ready"), items: Schema.Array(Option) }),
  Schema.Struct({ kind: Schema.Literal("loading") }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String }),
]);
export type PickerResults = typeof Results.Type;
const eventFields = {
  QueryChanged: { query: Schema.String },
  Selected: { item: Option },
};
const Events = UiSchema.TaggedEnum(eventFields);
const Message = UiSchema.TaggedEnum({
  Open: {},
  Close: {},
  ...eventFields,
});
const Picker = Html.component({
  name: "SearchablePicker",
  restore: false,
  props: Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    selected: Schema.NullOr(Option),
    query: Schema.String,
    results: Results,
    placeholder: Schema.String,
    disabled: Schema.Boolean,
    help: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
  model: Schema.Boolean,
  message: Message,
  events: Events,
}).make({
  init: () => false,
  onPropsChange: ({ disabled }, previous) =>
    disabled && !previous.disabled ? Message.Close() : undefined,
  update: {
    Open: () => true,
    Close: () => false,
    QueryChanged: ($, event) => $.emit(event),
    Selected: ($, event) => $.emit(event),
  },
  view: (h, open) => {
    const { id, label, query, selected, results, placeholder, disabled } =
      h.props;
    const feedback = fieldFeedback(h, id, h.props);
    const items = results.kind === "ready" ? results.items : [];
    const status =
      results.kind === "loading"
        ? "Loading options…"
        : results.kind === "error"
          ? results.message
          : items.length === 0
            ? "No matching options."
            : `${items.length} ${items.length === 1 ? "option" : "options"} available.`;
    return Combobox(h, {
      props: {
        id,
        open: open && !disabled,
        inputValue: query,
        value: selected?.value ?? null,
        items,
        filter: "none",
        inputInPopup: true,
        disabled,
        align: "start",
        sideOffset: 5,
        collisionPadding: 8,
        positionMethod: "fixed",
      },
      onEmit: {
        RequestedOpen: () => Message.Open(),
        RequestedClose: () => Message.Close(),
        RequestedInputValue: ({ inputValue }) =>
          Message.QueryChanged({ query: inputValue }),
        Picked: ({ value }) => {
          const item = items.find((option) => option.value === value);
          return item && Message.Selected({ item });
        },
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      view: (picker) =>
        h.div.class("wb-field wb-picker").children(
          picker.label(h.div.class("wb-field-label")).children(label),
          h.div
            .class("wb-select")
            .children(
              picker
                .trigger(h.button.class("wb-input").attrs(feedback.attrs))
                .children(
                  h.span.children(selected?.label ?? placeholder),
                  icon(h, "chevron-down"),
                ),
            ),
          ...feedback.content,
          picker.positioner(h.div.class("wb-select-positioner")).children(
            picker
              .popup(h.div.class("wb-action-menu wb-picker-popup"))
              .children(
                picker.input(
                  h.input.class("wb-input").attrs({
                    "aria-label": `Search ${label}`,
                    placeholder: "Search…",
                  }),
                ),
                picker
                  .status(
                    h.div.class(
                      items.length ? "wb-visually-hidden" : "wb-picker-status",
                    ),
                  )
                  .children(status),
                picker
                  .list(
                    h.div
                      .class("wb-picker-list")
                      .attr(
                        "aria-busy",
                        results.kind === "loading" ? "true" : undefined,
                      ),
                  )
                  .children(
                    picker.items.map(({ value, label }) =>
                      picker
                        .item({
                          element: h.div.class("wb-action-menu-option"),
                          value,
                        })
                        .children(
                          label,
                          picker
                            .itemIndicator({ element: h.span, value })
                            ?.children(icon(h, "check")),
                        ),
                    ),
                  ),
              ),
          ),
        ),
    });
  },
});

export interface SearchablePickerOptions<M> extends FieldFeedback {
  readonly id: string;
  readonly label: string;
  readonly selected: PickerOption | null;
  readonly query: string;
  readonly results: PickerResults;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly onQueryChange: (query: string) => M;
  readonly onSelect: (item: PickerOption) => M;
}

export function searchablePicker<M>(
  h: H<M>,
  options: SearchablePickerOptions<M>,
) {
  const {
    onQueryChange,
    onSelect,
    placeholder = "Choose an option",
    disabled = false,
    ...props
  } = options;
  return Picker(h, {
    key: options.id,
    props: { ...props, placeholder, disabled },
    onEmit: {
      QueryChanged: ({ query }) => onQueryChange(query),
      Selected: ({ item }) => onSelect(item),
    },
  });
}
