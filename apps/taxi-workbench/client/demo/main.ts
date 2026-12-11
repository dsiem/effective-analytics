import { FrameBrowser } from "@effective-analytics/workbench-ui/workspace-frame";
import { Effect, Layer } from "effect";
import { Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { Workbench } from "../src/app/component";
import { AppRoute } from "../src/app/route";
import { demoApi } from "./api";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing workbench root");

const notice = document.getElementById("demo-notice");
const noticeStorageKey = "databricks-effect-app.demo-notice-dismissed";
try {
  if (localStorage.getItem(noticeStorageKey) === "true") notice?.remove();
} catch {
  // The notice remains dismissible when storage is disabled.
}
document
  .getElementById("dismiss-demo-notice")
  ?.addEventListener("click", () => {
    notice?.remove();
    try {
      localStorage.setItem(noticeStorageKey, "true");
    } catch {
      // The dismissal still applies to the current page.
    }
  });

const props = Effect.gen(function* () {
  const frame = yield* FrameBrowser;
  return { ...(yield* Router.props(AppRoute)), ...frame.readPreferences() };
});

BrowserHost.mount(Workbench, props, root).pipe(
  Layer.provide([
    demoApi,
    FrameBrowser.layer({ themeStorageKey: "databricks-effect-app.theme.v1" }),
    BrowserRouter.layerHash({ routes: AppRoute }),
  ]),
  Layer.launch,
  Effect.runFork,
);
