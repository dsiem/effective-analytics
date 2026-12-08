import assert from "node:assert/strict";
import { test } from "node:test";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { Context, Effect, Schema } from "effect";
import * as QueryPage from "../src/query-page.js";

class Inventory extends Context.Service<
  Inventory,
  { available: Effect.Effect<number, string> }
>()("test/Inventory") {}
test("each query releases its resources before the page shows an error or the retry result", async () => {
  let attempts = 0;
  const released: number[] = [];
  const report = QueryPage.make({
    name: "Inventory",
    result: Schema.Natural,
    load: Effect.gen(function* () {
      const attempt = yield* Effect.acquireRelease(
        Effect.sync(() => ++attempts),
        (id) => Effect.sync(() => released.push(id)),
      );
      if (attempt === 1) return yield* Effect.fail("Inventory offline");
      return yield* Inventory.use((service) => service.available);
    }),
    heading: (h) => [h.h1("Inventory")],
    content: (h, count) => [h.output(String(count))],
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(report, {});
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Inventory offline");
      assert.deepEqual(released, [1]);
      yield* play.click("Try again");
      yield* play.expect(HtmlLocator.role("status")).toHaveText("7");
      assert.deepEqual(released, [1, 2]);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provideService(Inventory, {
        available: Effect.succeed(7),
      }),
    ),
  );
});
