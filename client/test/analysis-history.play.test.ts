import { test } from "node:test";
import { Effect } from "effect";
import { HtmlLocator } from "@effect/ui/html/testing";
import { playWorkbench, runPlay } from "./app-play";

test("refreshing recent runs keeps the list visible through a failure and retry", () => {
  let reads = 0;
  const entry = {
    id: 123,
    state: "succeeded",
    startedAt: null,
    endedAt: null,
    requestedBy: null,
  };
  return runPlay(
    "/analysis",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
      const refresh = HtmlLocator.role("button", { name: "Refresh" });
      const run = HtmlLocator.role("link", { name: /Run #123/ });
      yield* page.expect(run).toExist();
      yield* page.click(refresh);
      yield* page
        .expect(HtmlLocator.role("alert"))
        .toHaveText("History unavailable");
      yield* page.expect(run).toExist();
      yield* page.click(refresh);
      yield* page.expect(run).toExist();
      yield* page.expect(HtmlLocator.role("alert")).toHaveCount(0);
    }),
    (url) => {
      if (url.pathname !== "/api/analysis-runs") return undefined;
      return ++reads === 2
        ? Response.json(
            {
              error: {
                code: "workspace_timeout",
                message: "History unavailable",
              },
            },
            { status: 504 },
          )
        : Response.json([entry]);
    },
  );
});
