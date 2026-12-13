import { Q, Scalar } from "@effective-analytics/query";
import { metricView } from "@effective-analytics/query/metric-view";
import { report } from "@effective-analytics/query/http";
import * as RunPage from "@effective-analytics/workbench-ui/run-page";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient, HttpApiGroup } from "effect/http-api";
import { Command, Route, Router, UiSchema } from "effect/ui";
import { BrowserRouter, BrowserHost, Html } from "effect/ui/html";
import { Effect, Layer, Schema } from "effect";

const Routes = Route.union({
  Home: Route.make("/"),
  Run: Route.make("/runs/:id", { params: { id: Schema.String } }),
});
const attempted = new Set<string>();
const results = Q.relation("Results", { id: Scalar.text, label: Scalar.text });
const read = Q.from(results).pipe(
  Q.where((row) => Q.eq(row.id, Q.param("id", Scalar.text))),
  Q.select((row) => ({ label: row.label })),
);
const orders = metricView({
  dimensions: { region: Scalar.text },
  measures: { orders: Scalar.int8 },
}).select({ dimensions: ["region"], measures: ["orders"] });
const reports = HttpApiGroup.make("reports")
  .add(report("result", read).endpoint, report("orders", orders).endpoint)
  .prefix("/reports");
const client = HttpApiClient.fromGroup(reports, {
  baseUrl: location.origin,
}).pipe(Effect.provide(FetchHttpClient.layer));
const runs = RunPage.make({
  name: "Analysis",
  draft: Schema.String,
  initial: "",
  id: Schema.String,
  summary: Schema.String,
  status: Schema.String,
  report: Schema.String,
  list: Effect.succeed(["stock"]),
  loadStatus: (id) => Effect.succeed(id),
  phase: () => ({ _tag: "Ready" }),
  loadReport: (id) =>
    Effect.gen(function* () {
      const api = yield* client;
      const rows = yield* api.result({ payload: { id } });
      return rows.map((row) => row.label).join(", ");
    }).pipe(Effect.mapError(() => "Report unavailable")),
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
  heading: (h) => [h.h1("Analysis")],
  form: (h, draft, changed, busy) => [
    h.label.children(
      "Category",
      h.input
        .value(draft)
        .on("input", ({ value }) => changed(value))
        .disabled(busy),
    ),
  ],
  historyEntry: (id) => ({
    href: Routes.print(Routes.Run({ params: { id } })),
    label: id,
    detail: "Previous run",
  }),
  result: (h, _, report) => [h.p(report)],
});

const Message = UiSchema.TaggedEnum({
  Navigated: { route: Routes, visit: Schema.Int },
  Open: { id: Schema.String },
});
const Workspace = Html.component({
  name: "RunHistory",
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
    runs.Page(h, {
      props: { selected: route._tag === "Run" ? route.params.id : null, visit },
      onEmit: { Accepted: ({ id }) => Message.Open({ id }) },
    }),
});
const root = document.getElementById("app");
if (!root) throw new Error("Missing root");
BrowserHost.mount(Workspace, Router.props(Routes), root).pipe(
  Layer.provide([
    runs.submissionLayer,
    BrowserRouter.layer({ routes: Routes }),
  ]),
  Layer.launch,
  Effect.runFork,
);
