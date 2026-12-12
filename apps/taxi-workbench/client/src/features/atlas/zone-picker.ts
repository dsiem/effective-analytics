import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Combobox } from "effect/ui/kit";
import { icon } from "@effective-analytics/ui-controls";
import { segmentedControlClasses } from "@effective-analytics/workbench-ui";

const Item = Schema.Struct({ value: Schema.String, label: Schema.String });
const Picked = UiSchema.TaggedEnum({ Picked: { id: Schema.Int } });
const Message = UiSchema.TaggedEnum({
  Opened: {},
  Closed: {},
  Searched: { query: Schema.String },
  Picked: { id: Schema.Int },
});

export const atlasPickerAnchor = "atlas-zone-picker-anchor";

export const ZonePicker = Html.component({
  name: "AtlasZonePicker",
  restore: false,
  props: Schema.Struct({
    endpoint: Schema.Literals(["From", "To"]),
    mobile: Schema.Boolean,
    selected: Schema.NullOr(Item),
    items: Schema.Array(Item),
  }),
  model: Schema.NullOr(Schema.String),
  message: Message,
  events: Picked,
}).make({
  init: () => null,
  update: {
    Opened: () => "",
    Closed: () => null,
    Searched: ($, { query }) => ($.model === null ? null : query),
    Picked: ($, { id }) => $.set(null).emit(Picked.Picked({ id })),
  },
  view: (h, query) => {
    const { endpoint, selected, mobile, items } = h.props;
    const label = selected?.label ?? "No published routes";
    const title =
      endpoint === "From" ? "Choose an origin" : "Choose a destination";
    return Combobox(h, {
      props: {
        id: endpoint === "From" ? "atlas-origin" : "atlas-destination",
        open: query !== null,
        inputValue: query ?? "",
        inputInPopup: true,
        autoHighlight: true,
        value: selected?.value ?? null,
        items: selected
          ? [selected, ...items.filter((item) => item.value !== selected.value)]
          : items,
        disabled: selected === null,
        positionMethod: "fixed",
        align: "start",
        ...(mobile
          ? { anchor: atlasPickerAnchor, side: "top", sideOffset: 0 }
          : { sideOffset: 5 }),
      },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        RequestedInputValue: ({ inputValue }) =>
          Message.Searched({ query: inputValue }),
        Picked: ({ value }) =>
          typeof value === "string"
            ? Message.Picked({ id: Number(value) })
            : undefined,
        Highlighted: () => undefined,
        Settled: () => undefined,
      },
      view: (picker) =>
        h.div.class("atlas-zone").children(
          picker
            .trigger(
              h.button
                .class(segmentedControlClasses.option)
                .attr("aria-label", `${endpoint}: ${label}`),
            )
            .children(h.span.children(label), icon(h, "chevron-down")),
          picker.positioner(h.div.class("wb-select-positioner")).children(
            picker
              .popup(
                h.div.class(
                  "wb-action-menu wb-picker-popup atlas-zone-popup",
                  mobile && "atlas-zone-sheet",
                ),
              )
              .children(
                picker.label(h.div.class("wb-field-label")).children(title),
                picker.input(
                  h.input.class("wb-input").attrs({
                    "aria-label": "Find a taxi zone",
                    placeholder: "Find a taxi zone",
                  }),
                ),
                picker
                  .empty(
                    h.div.class(
                      picker.listEmpty
                        ? "wb-picker-status"
                        : "wb-visually-hidden",
                    ),
                  )
                  .children("No matching taxi zones."),
                picker.list(h.div.class("wb-picker-list")).children(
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
