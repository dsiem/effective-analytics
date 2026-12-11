import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { searchablePicker } from "@effective-analytics/ui-controls";
import {
  card,
  metric,
  panelHeader,
  seriesChart,
  title,
} from "@effective-analytics/workbench-ui";
import "@effective-analytics/workbench-ui/styles.css";

const warehouses = [
  { value: "north", label: "North depot" },
  { value: "south", label: "South depot" },
];
const observations = [
  { day: "2026-03-01", warehouse: "north", available: 0.05, target: 2 },
  { day: "2026-03-02", warehouse: "north", available: 0.1, target: 2 },
  { day: "2026-03-15", warehouse: "north", available: 1.75, target: 2 },
  { day: "2026-03-01", warehouse: "south", available: 1.5, target: 2 },
  { day: "2026-03-02", warehouse: "south", available: null, target: 2 },
  { day: "2026-03-15", warehouse: "south", available: 2.5, target: 2 },
];
const Message = UiSchema.TaggedEnum({
  Search: { query: Schema.String },
  Select: { warehouse: Schema.String },
});
const Dashboard = Html.component({
  name: "WarehouseStock",
  model: Schema.Struct({ warehouse: Schema.String, query: Schema.String }),
  message: Message,
}).make({
  init: () => ({ warehouse: "north", query: "" }),
  update: {
    Search: ($, { query }) => ({ ...$.model, query }),
    Select: (_, { warehouse }) => ({ warehouse, query: "" }),
  },
  view: (h, model) => {
    const selected = warehouses.find((item) => item.value === model.warehouse);
    const stock = observations.filter(
      (row) => row.warehouse === model.warehouse,
    );
    const latest = stock.at(-1);
    return h.div.children(
      title(
        h,
        "Warehouse stock",
        "Available pallets against the restock target.",
        [
          searchablePicker(h, {
            id: "warehouse",
            label: "Warehouse",
            selected: selected ?? null,
            query: model.query,
            results: {
              kind: "ready",
              items: warehouses.filter((item) =>
                item.label.toLowerCase().includes(model.query.toLowerCase()),
              ),
            },
            onQueryChange: (query) => Message.Search({ query }),
            onSelect: ({ value }) => Message.Select({ warehouse: value }),
          }),
        ],
      ),
      h.div.class("wb-report-panels").children(
        metric(h, {
          label: "Available pallets",
          value:
            latest?.available == null
              ? "No reading"
              : {
                  current: latest.available,
                  reference: latest.target,
                  referenceLabel: "Restock target",
                  better: "higher",
                },
          detail: latest?.day ?? "No observations",
        }),
        card(h, [
          panelHeader(h, { title: "Stock by date" }),
          seriesChart(h, stock, {
            title: "Available and target pallets",
            kind: "line",
            label: (row) => row.day,
            time: (row) => Date.parse(row.day),
            maxGapMs: 86_400_000,
            showDataTable: true,
            series: [
              { name: "Available", value: (row) => row.available },
              { name: "Target", value: (row) => row.target },
            ],
          }),
        ]),
      ),
    );
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("Missing warehouse dashboard container");
Effect.runFork(Layer.launch(BrowserHost.mount(Dashboard, {}, root)));
