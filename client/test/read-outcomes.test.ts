import { test } from "node:test";
import { Effect } from "effect";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { playWorkbench, runPlay } from "./app-play";

function unavailable(message: string) {
  return Response.json(
    { error: { code: "workspace_timeout", message } },
    { status: 504 },
  );
}

function denied(message: string) {
  return Response.json(
    { error: { code: "permission_denied", message } },
    { status: 403 },
  );
}

test("a run read keeps its ordinary fallback and replaces it after denial", () => {
  const run = {
    id: 123,
    state: "unknown",
    startedAt: null,
    endedAt: null,
    input: null,
    reason: null,
  };
  const responses = [
    Response.json({ ...run, requestedBy: "First fixture" }),
    unavailable("First read timed out"),
    denied("Run access denied"),
    unavailable("Retry timed out"),
    Response.json({ ...run, requestedBy: "Fresh fixture" }),
  ];
  return runPlay(
    "/analysis?run=123",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
      const original = Locator.text("Started by First fixture");
      const check = HtmlLocator.role("button", { name: "Check status" });
      const alert = HtmlLocator.role("alert");
      yield* page.expect(original).toExist();
      yield* page.click(check);
      yield* page.expect(alert).toHaveText("First read timed out");
      yield* page.expect(original).toExist();

      yield* page.click(check);
      yield* page.expect(alert).toHaveText("Run access denied");
      yield* page.expect(original).toBeAbsent();
      yield* page.click(check);
      yield* page.expect(alert).toHaveText("Retry timed out");
      yield* page.expect(original).toBeAbsent();

      yield* page.click(check);
      yield* page.expect(Locator.text("Started by Fresh fixture")).toExist();
      yield* page.expect(original).toBeAbsent();
    }),
    (url) =>
      url.pathname === "/api/analysis-runs/123" ? responses.shift() : undefined,
  );
});
