import { segmentedControlClasses } from "@dsiem/workbench-ui";
import {
  CalendarRange,
  dateField,
  field,
  filterPanel,
} from "@dsiem/workbench-ui/filters";
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { makeRadioGroup } from "effect/ui/kit";

const Stock = Schema.Literals(["open", "closed"]);
const StockGroup = makeRadioGroup({ value: Stock });
const Message = UiSchema.TaggedEnum({
  Selected: { stock: Stock },
  EditedBin: { bin: Schema.String },
  EditedDate: { date: Schema.String },
  Applied: {},
});
const bounds = CalendarRange.Bounded({
  minDate: "2026-03-15",
  maxDate: "2026-03-31",
});
const Inventory = Html.component({
  name: "InventoryFilters",
  model: Schema.Struct({
    stock: Stock,
    bin: Schema.String,
    date: Schema.String,
  }),
  message: Message,
}).make({
  init: () => ({ stock: "open", bin: "", date: "2026-03-15" }),
  update: {
    Selected: ($, { stock }) => $.evolve({ stock }),
    EditedBin: ($, { bin }) => $.evolve({ bin }),
    EditedDate: ($, { date }) => $.evolve({ date }),
    Applied: ($) => $.model,
  },
  view: (h, model) =>
    filterPanel(h, {
      label: "Inventory filters",
      toolbar: [
        StockGroup(h, {
          props: {
            value: model.stock,
            items: [{ value: "open" }, { value: "closed" }],
          },
          onEmit: { Picked: ({ value }) => Message.Selected({ stock: value }) },
          view: (group) =>
            group
              .root(
                h.div
                  .attr("aria-label", "Stock status")
                  .class(segmentedControlClasses.group),
              )
              .children(
                Stock.literals.map((value) =>
                  group
                    .radio({
                      element: h.button.class(segmentedControlClasses.option),
                      value,
                    })
                    .children(value === "open" ? "Open" : "Closed"),
                ),
              ),
        }),
      ],
      fields: [
        field(h, {
          id: "inventory-bin",
          label: "Storage bin",
          value: model.bin,
          onInput: (bin) => Message.EditedBin({ bin }),
        }),
        dateField(h, {
          id: "inventory-date",
          label: "Stock date",
          calendarLabel: "Choose stock date",
          value: model.date,
          bounds,
          onInput: (date) => Message.EditedDate({ date }),
        }),
      ],
      hasChanges: true,
      onApply: Message.Applied(),
    }),
});
const root = document.getElementById("app");
if (!root) throw new Error("Missing inventory root");
Effect.runFork(Layer.launch(BrowserHost.mount(Inventory, {}, root)));
