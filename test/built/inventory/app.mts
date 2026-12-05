import {
  segmentedControlClasses,
  title,
  metricGrid,
  seriesChart,
  recordTable,
  type H,
} from "@dsiem/workbench-ui";
import {
  CalendarRange,
  dateField,
  dateRangeField,
  field,
  filterPanel,
} from "@dsiem/workbench-ui/filters";
import { Effect, Layer, Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { makeRadioGroup } from "effect/ui/kit";

import * as Layout from "@dsiem/workbench-ui/frame-layout";
import * as Theme from "@dsiem/workbench-ui/frame-theme";
import {
  FrameBrowser,
  frameCommands,
  frameSubscriptions,
  workspaceFrame,
} from "@dsiem/workbench-ui/workspace-frame";

const bins = [
  { name: "A1", available: 3, target: 7 },
  { name: "B4", available: 8, target: 8 },
  { name: "C2", available: 2, target: 5 },
];

function report<M>(h: H<M>) {
  return h.section.children(
    metricGrid(h, bins, [
      {
        label: "Bins below target",
        value: (rows) =>
          String(rows.filter((row) => row.available < row.target).length),
        detail: "Current inventory",
      },
    ]),
    seriesChart(h, bins, {
      title: "Restock quantity by bin",
      kind: "area",
      label: (row) => row.name,
      value: (row) => row.target - row.available,
    }),
    recordTable(h, bins, {
      caption: "Bin stock levels",
      key: (row) => row.name,
      columns: [
        { header: "Bin", cell: (row) => row.name },
        { header: "In stock", cell: (row) => String(row.available) },
      ],
    }),
  );
}

const Stock = Schema.Literals(["open", "closed"]);
const StockGroup = makeRadioGroup({ value: Stock });
const Range = Schema.Struct({ from: Schema.String, to: Schema.String });
const rangeFields = ["received", "audit"] as const;
const Message = UiSchema.TaggedEnum({
  Selected: { stock: Stock },
  EditedBin: { bin: Schema.String },
  EditedDate: { date: Schema.String },
  EditedRange: {
    field: Schema.Literals(rangeFields),
    update: Schema.Struct({
      from: Schema.optionalKey(Schema.String),
      to: Schema.optionalKey(Schema.String),
    }),
  },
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
    received: Range,
    audit: Range,
  }),
  message: Message,
}).make({
  init: () => ({
    stock: "open",
    bin: "",
    date: "2026-03-15",
    received: { from: "2026-03-16", to: "2026-03-20" },
    audit: { from: "2026-02-28", to: "" },
  }),
  update: {
    Selected: ($, { stock }) => $.evolve({ stock }),
    EditedBin: ($, { bin }) => $.evolve({ bin }),
    EditedDate: ($, { date }) => $.evolve({ date }),
    EditedRange: ($, { field, update }) =>
      $.evolve({ [field]: { ...$.model[field], ...update } }),
    Applied: ($) => $.model,
  },
  view: (h, model) =>
    h.main.children(
      title(h, "Replenishment", "Current stock against target"),
      filterPanel(h, {
        label: "Inventory filters",
        toolbar: [
          StockGroup(h, {
            props: {
              value: model.stock,
              items: [{ value: "open" }, { value: "closed" }],
            },
            onEmit: {
              Picked: ({ value }) => Message.Selected({ stock: value }),
            },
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
          ...rangeFields.map((field) =>
            dateRangeField(h, {
              id: "inventory-" + field,
              label: field === "received" ? "Received dates" : "Audit dates",
              value: model[field],
              bounds: field === "received" ? bounds : CalendarRange.Unbounded(),
              onInput: (update) => Message.EditedRange({ field, update }),
            }),
          ),
        ],
        hasChanges: true,
        onApply: Message.Applied(),
      }),
      report(h),
    ),
});
const root = document.getElementById("app");
if (!root) throw new Error("Missing inventory root");
if (location.search === "?workspace") {
  document.documentElement.setAttribute("data-workbench", "");
  root.removeAttribute("data-workbench");
  const FrameMessage = UiSchema.TaggedEnum({
    Layout: { message: Layout.Message },
    Theme: { message: Theme.Message },
  });
  const onLayout = (message: Layout.Message) =>
    FrameMessage.Layout({ message });
  const onTheme = (message: Theme.Message) => FrameMessage.Theme({ message });
  const Workspace = Html.component({
    name: "InventoryWorkspace",
    model: Schema.Struct({ layout: Layout.Model, theme: Theme.Model }),
    message: FrameMessage,
  })
    .make({
      init: () => ({ layout: Layout.init(), theme: Theme.init() }),
      update: {
        Layout: ($, { message }) => {
          const step = Layout.update($.model.layout, message);
          return $.evolve({ layout: step.model }).run(...(step.commands ?? []));
        },
        Theme: ($, { message }) => {
          const step = Theme.update($.model.theme, message);
          return $.evolve({ theme: step.model }).run(...(step.commands ?? []));
        },
      },
      subscriptions: () =>
        frameSubscriptions<typeof FrameMessage.Type>(onLayout, onTheme),
      view: (h, model) =>
        workspaceFrame(h, {
          ...model,
          onLayout,
          onTheme,
          brand: {
            name: "Inventory",
            description: "Operations",
            href: "/",
            icon: "route",
          },
          current: "Stock",
          links: [
            {
              id: "stock",
              label: "Stock",
              href: "/",
              icon: "table-2",
              current: true,
            },
          ],
          contentLandmark: "div",
          content: [Inventory(h, { props: {} })],
        }),
    })
    .pipe(Component.provide(frameCommands));
  BrowserHost.mount(Workspace, {}, root).pipe(
    Layer.provide(FrameBrowser.layer({ themeStorageKey: "inventory.theme" })),
    Layer.launch,
    Effect.runFork,
  );
} else {
  Effect.runFork(Layer.launch(BrowserHost.mount(Inventory, {}, root)));
}
