import { test } from "node:test";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Effect } from "effect";
import { playWorkbench, runPlay } from "./app-play";

test("Genie uses applied scope while a different ZIP is still a draft", () => {
  const url = "/trips?from=2016-01-10&to=2016-01-20&zip=10001";
  return runPlay(
    url,
    Effect.gen(function* () {
      const p = yield* playWorkbench();
      yield* p.type(HtmlLocator.label("Pickup ZIP code"), "10002");
      yield* p.click(HtmlLocator.role("button", { name: "Ask Genie" }));
      yield* p
        .expect(
          HtmlLocator.role("region", {
            name: "Explore view for your next question",
          }),
        )
        .toHaveText(
          /Jan 10, 2016 – Jan 20, 2016.*Pickup ZIP 10001.*Applied filters included/s,
        );
    }),
  );
});
