import { recordGrid } from "@effective-analytics/table";
import {
  CalendarRange,
  dateField,
  dateRangeField,
} from "@effective-analytics/ui-controls";
import {
  metric,
  segmentedControlClasses,
  seriesChart,
  title,
} from "@effective-analytics/workbench-ui";
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";

const bounds = CalendarRange.Bounded({
  minDate: "2026-03-15",
  maxDate: "2026-03-31",
});
const Range = Schema.Struct({ from: Schema.String, to: Schema.String });
const ranges = ["received", "audit"] as const;
const Message = UiSchema.TaggedEnum({
  Select: { status: Schema.String },
  Date: { date: Schema.String },
  Range: { field: Schema.Literals(ranges), value: Range },
});
const values = [1, 2];
const Controls = Html.component({
  name: "StyledControls",
  model: Schema.Struct({
    status: Schema.String,
    date: Schema.String,
    received: Range,
    audit: Range,
  }),
  message: Message,
}).make({
  init: () => ({
    status: "Open",
    date: "2026-03-15",
    received: { from: "2026-03-16", to: "2026-03-20" },
    audit: { from: "2026-02-28", to: "" },
  }),
  update: {
    Select: ($, { status }) => $.evolve({ status }),
    Date: ($, { date }) => $.evolve({ date }),
    Range: ($, { field, value }) => $.evolve({ [field]: value }),
  },
  view: (h, model) =>
    h.main.children(
      title(h, "Controls", "Embedded styles"),
      h.div.class(segmentedControlClasses.group).children(
        ["Open", "Closed"].map((label) =>
          h.label.children(
            h.input
              .attr("type", "radio")
              .attr("name", "status")
              .checked(label === model.status)
              .on("change", () => Message.Select({ status: label })),
            h.span.class(segmentedControlClasses.option).children(label),
          ),
        ),
      ),
      dateField(h, {
        id: "date",
        label: "Stock date",
        calendarLabel: "Choose stock date",
        value: model.date,
        error: model.date ? undefined : "Enter a stock date.",
        bounds,
        onInput: (date) => Message.Date({ date }),
      }),
      ...ranges.map((field) =>
        dateRangeField(h, {
          id: field,
          label: field === "received" ? "Received dates" : "Audit dates",
          value: model[field],
          bounds: field === "received" ? bounds : CalendarRange.Unbounded(),
          onInput: (update) =>
            Message.Range({ field, value: { ...model[field], ...update } }),
        }),
      ),
      h.section.children(
        metric(h, {
          label: "Count",
          value: String(values.length),
          detail: "Rows",
        }),
        seriesChart(h, values, {
          title: "Values",
          kind: "area",
          label: String,
          value: Number,
        }),
        recordGrid(h, values, {
          caption: "Values",
          key: String,
          headers: ["Value"],
          cells: (value) => [String(value)],
        }),
      ),
    ),
});
const root = document.getElementById("app");
if (!root) throw new Error("Missing root");
Effect.runFork(Layer.launch(BrowserHost.mount(Controls, {}, root)));
