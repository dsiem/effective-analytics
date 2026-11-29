import { CursorPage } from "@dsiem/workbench-core/contracts";
import { createRunPage } from "@dsiem/workbench-ui/run-page";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

const Stock = Schema.Struct({ category: Schema.String, units: Schema.Number });
const attempted = new Set<string>();
const InventoryPage = createRunPage({
  name: "InventoryAnalysis",
  draft: Schema.String,
  initial: "",
  run: Schema.String,
  report: CursorPage(Stock, Schema.String),
  list: Effect.succeed(["Warehouse stock"]),
  selection: Effect.succeed({
    run: "Warehouse stock",
    report: { rows: [{ category: "bulk", units: 20 }], nextCursor: null },
  }),
  submit: (draft, id) => {
    if (!attempted.has(draft)) {
      attempted.add(draft);
      return Effect.fail(`Request ${id} failed`);
    }
    return Effect.succeed(`#${encodeURIComponent(draft)}/${id}`);
  },
  heading: (h) => [h.h1("Inventory analysis")],
  form: (h, draft, changed, busy) => [
    h.label.children(
      "Category",
      h.input
        .value(draft)
        .on("input", ({ value }) => changed(value))
        .disabled(busy),
    ),
  ],
  historyEntry: (run) => ({ href: "#stock", label: run, detail: "Inventory" }),
  result: (h, run, report) =>
    report.rows.map((row) =>
      h.p(`${run}: ${row.units} units (${row.category})`),
    ),
});

const root = document.getElementById("app");
if (!root) throw new Error("Missing inventory root");
BrowserHost.mount(InventoryPage, {}, root).pipe(Layer.launch, Effect.runFork);
