import assert from "node:assert/strict";
import { test } from "node:test";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { TestHost } from "@effect/ui/testing";
import { Context, Effect, Schema } from "effect";
import { createQueryPage } from "../src/query-page.js";

class Inventory extends Context.Service<
  Inventory,
  { available: Effect.Effect<number, string> }
>()("test/Inventory") {}
test("a failed query shows its error and can retry with the same inventory service", async () => {
  let attempts = 0;
  const report = createQueryPage({
    name: "Inventory",
    result: Schema.Natural,
    load: Inventory.use((service) => service.available),
    heading: (h) => [h.h1("Inventory")],
    content: (h, count) => [h.output(String(count))],
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(report, {});
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Inventory offline");
      yield* play.click("Try again");
      yield* play.expect(HtmlLocator.role("status")).toHaveText("7");
      assert.equal(attempts, 2);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provideService(Inventory, {
        available: Effect.suspend(() =>
          ++attempts === 1
            ? Effect.fail("Inventory offline")
            : Effect.succeed(7),
        ),
      }),
    ),
  );
});
