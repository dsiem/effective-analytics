import { CursorPage } from "@dsiem/workbench-core/contracts";
import * as RunPage from "@dsiem/workbench-ui/run-page";
import { Command, Route, Router, UiSchema } from "@effect/ui";
import { BrowserRouter, BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

const Stock = Schema.Struct({ category: Schema.String, units: Schema.Number });
const Routes = Route.union({
  Home: Route.make("/"),
  Run: Route.make("/runs/:id", { params: { id: Schema.String } }),
});
const attempted = new Set<string>();
const inventory = RunPage.make({
  name: "InventoryAnalysis",
  draft: Schema.String,
  initial: "",
  id: Schema.String,
  summary: Schema.Struct({ id: Schema.String, label: Schema.String }),
  status: Schema.Struct({ warehouse: Schema.String, ready: Schema.Boolean }),
  report: CursorPage(Stock, Schema.String),
  list: Effect.succeed([{ id: "stock", label: "Warehouse stock" }]),
  loadStatus: (id) => Effect.succeed({ warehouse: id, ready: true }),
  phase: ({ ready }) =>
    ready
      ? { _tag: "Ready" }
      : { _tag: "Pending", pollAfter: "3 seconds", text: "Preparing stock" },
  loadReport: () =>
    Effect.succeed({
      rows: [{ category: "bulk", units: 20 }],
      nextCursor: null,
    }),
  submit: (draft, id) => {
    if (!attempted.has(draft)) {
      attempted.add(draft);
      return Effect.fail({ kind: "uncertain" as const, id });
    }
    return Effect.succeed(`${draft}-${id}`);
  },
  idempotency: {
    key: (draft) => draft,
    retainIdOnFailure: (error) => error.kind === "uncertain",
  },
  submitError: (error) => `Request ${error.id} failed`,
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
  historyEntry: ({ id, label }) => ({
    href: Routes.print(Routes.Run({ params: { id } })),
    label,
    detail: "Inventory",
  }),
  result: (h, { warehouse }, report) =>
    report.rows.map((row) =>
      h.p(`${warehouse}: ${row.units} units (${row.category})`),
    ),
});

const Message = UiSchema.TaggedEnum({
  Navigated: { route: Routes, visit: Schema.Int },
  Open: { id: Schema.String },
});
const Workspace = Html.component({
  name: "InventoryWorkspace",
  props: Schema.Struct({ route: Routes }),
  model: Schema.Struct({ route: Routes, visit: Schema.Int }),
  message: Message,
}).make({
  init: ({ props }) => ({ route: props.route, visit: 0 }),
  update: {
    Navigated: (_, { route, visit }) => ({ route, visit }),
    Open: ($, { id }) =>
      $.run(
        Command.asNoop(Router.push(Routes, Routes.Run({ params: { id } }))),
      ),
  },
  subscriptions: ({ model }) => [
    Router.subscription(Routes, model.route, (route, location) =>
      Message.Navigated({ route, visit: location.seq }),
    ),
  ],
  view: (h, { route, visit }) =>
    inventory.Page(h, {
      props: { selected: route._tag === "Run" ? route.params.id : null, visit },
      onEmit: { Accepted: ({ id }) => Message.Open({ id }) },
    }),
});
const root = document.getElementById("app");
if (!root) throw new Error("Missing inventory root");
BrowserHost.mount(Workspace, Router.props(Routes), root).pipe(
  Layer.provide([
    inventory.submissionLayer,
    BrowserRouter.layer({ routes: Routes }),
  ]),
  Layer.launch,
  Effect.runFork,
);
