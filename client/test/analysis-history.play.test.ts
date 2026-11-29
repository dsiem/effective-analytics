import { test } from "node:test";
import { Effect } from "effect";
import { HtmlLocator } from "@effect/ui/html/testing";
import { playWorkbench, runPlay } from "./app-play";

test("refreshing recent runs keeps the list visible through a timeout and clears it across retries after a denial", () => {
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
      for (const message of ["History access denied", "History unavailable"]) {
        yield* page.click(refresh);
        yield* page.expect(HtmlLocator.role("alert")).toHaveText(message);
        yield* page.expect(run).toBeAbsent();
      }
      yield* page.click(refresh);
      yield* page.expect(run).toExist();
    }),
    (url) => {
      if (url.pathname !== "/api/analysis-runs") return undefined;
      reads++;
      if (reads === 4)
        return Response.json(
          {
            error: {
              code: "permission_denied",
              message: "History access denied",
            },
          },
          { status: 403 },
        );
      return reads === 2 || reads === 5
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
