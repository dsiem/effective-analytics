import assert from "node:assert/strict";
import { test } from "node:test";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import * as TestClock from "effect/testing/TestClock";
import * as RunLifecycle from "../src/run-lifecycle.js";

test("polls through a transient failure, stops on readiness, and retries only the report", async () => {
  const status = Schema.Literals(["pending", "ready"]);
  let checks = 0;
  let reports = 0;
  const runs = RunLifecycle.make({
    name: "InventoryRefresh",
    id: Schema.String,
    status,
    statusError: Schema.String,
    report: Schema.String,
    reportError: Schema.String,
    phase: (value) =>
      value === "pending"
        ? { _tag: "Pending", pollAfter: "1 second" }
        : { _tag: "Ready" },
    loadStatus: () =>
      Effect.suspend(() => {
        checks++;
        if (checks === 2) return Effect.fail("Temporary timeout");
        return Effect.succeed<typeof status.Type>(
          checks === 1 ? "pending" : "ready",
        );
      }),
    loadReport: () =>
      Effect.suspend(() =>
        ++reports === 1
          ? Effect.fail("Try again")
          : Effect.succeed("Stock counted"),
      ),
  });
  const selection = { id: "daily", visit: 1 };
  const Screen = Html.component({
    name: "InventoryStatus",
    model: Schema.Null,
    message: Schema.TaggedStruct("Retry", {}),
    queries: runs.queries(() => selection),
  })
    .make({
      init: () => null,
      update: ($) => $.run(runs.retryReport(selection)),
      view: (h) =>
        h.main.children(
          h.output(AsyncResult.getOrElse(h.queries.report, () => "Waiting")),
          h.button.on("click", { _tag: "Retry" }).children("Retry"),
        ),
    })
    .pipe(Component.provide(runs.layer));

  await Effect.runPromise(
    Effect.gen(function* () {
      const page = yield* HtmlPlay.make(Screen, {});
      yield* TestHost.settle;
      assert.deepEqual([checks, reports], [1, 0]);
      yield* TestClock.adjust("1 second");
      yield* TestHost.settle;
      assert.deepEqual([checks, reports], [2, 0]);
      yield* TestClock.adjust("1 second");
      yield* TestHost.settle;
      assert.deepEqual([checks, reports], [3, 1]);
      yield* page.click("Retry");
      yield* page
        .expect(HtmlLocator.role("status"))
        .toHaveText("Stock counted");
      yield* TestClock.adjust("3 seconds");
      assert.deepEqual([checks, reports], [3, 2]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        TestHost.layer().pipe(Layer.provideMerge(TestClock.layer())),
      ),
    ),
  );
});
