import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { FrameBrowser } from "@effective-analytics/workbench-ui/workspace-frame";
import { Effect, Layer } from "effect";
import { Workbench } from "./app/component";
import { AppRoute } from "./app/route";
import { ApiClient } from "./lib/api-client";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing workbench root");
const props = Effect.gen(function* () {
  const frame = yield* FrameBrowser;
  return { ...(yield* Router.props(AppRoute)), ...frame.readPreferences() };
});
BrowserHost.mount(Workbench, props, root).pipe(
  Layer.provide([
    ApiClient.layer,
    FrameBrowser.layer({ themeStorageKey: "databricks-effect-app.theme.v1" }),
    BrowserRouter.layer({ routes: AppRoute }),
  ]),
  Layer.launch,
  Effect.runFork,
);
