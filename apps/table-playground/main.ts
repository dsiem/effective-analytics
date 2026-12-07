import { localTable } from "@dsiem/workbench-ui";
import "@dsiem/workbench-ui/styles.css";
import { Effect, Layer, Schema } from "effect";
import { BrowserHost, Html } from "effect/ui/html";
import "./style.css";

const Playground = Html.component({
  name: "TablePlayground",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    localTable(h, {
      caption: "Daily rooftop solar readings",
      columns: [
        { name: "Date", kind: "date" },
        { name: "Roof", kind: "text" },
        { name: "Weather", kind: "text" },
        { name: "Energy (kWh)", kind: "number" },
        { name: "Peak (kW)", kind: "number" },
      ],
      rows: [
        ["2026-06-01", "Library", "Clear", "86", "14.2"],
        ["2026-06-01", "Market", "Clear", "123", "21.0"],
        ["2026-06-01", "School", "Clear", "109", "18.6"],
        ["2026-06-02", "Library", "Overcast", "29", "6.3"],
        ["2026-06-02", "Market", "Overcast", "46", "9.4"],
        ["2026-06-02", "School", "Overcast", "38", null],
        ["2026-06-03", "Library", "Partly cloudy", "57", "13.9"],
        ["2026-06-03", "Market", "Partly cloudy", "91", "19.8"],
        ["2026-06-03", "School", "Partly cloudy", "76", "17.1"],
        ["2026-06-04", "Library", "Clear", "92", "14.8"],
        ["2026-06-04", "Market", "Clear", "136", "22.4"],
        ["2026-06-04", "School", "Clear", "117", "19.3"],
      ],
      truncated: false,
    }),
});

const root = document.getElementById("table");
if (!root) throw new Error("Missing table container");
Effect.runFork(Layer.launch(BrowserHost.mount(Playground, {}, root)));
