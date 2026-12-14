import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Fiber, Option, Stream } from "effect";
import { TestClock } from "effect/testing";
import {
  CancelRead,
  elapsedTime,
  notices,
  progressLayer,
  withProgress,
} from "@effective-analytics/workbench-ui/query-progress";

test("elapsed time counts completed minutes and pads seconds", () => {
  assert.equal(elapsedTime(0), "0:00");
  assert.equal(elapsedTime(59), "0:59");
  assert.equal(elapsedTime(60), "1:00");
  assert.equal(elapsedTime(87), "1:27");
});

test("each read has its own slow threshold and removes its notice on exit", async () => {
  const slow = Stream.runHead(notices).pipe(
    Effect.map((current) =>
      Option.getOrThrow(current)
        .filter((read) => read.slow)
        .map((read) => read.label),
    ),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const records = yield* Effect.never.pipe(
        withProgress("records"),
        Effect.forkChild,
      );
      const currentReads = Stream.runHead(notices).pipe(
        Effect.map(Option.getOrThrow),
      );
      yield* TestClock.adjust("399 millis");
      assert.deepEqual(
        (yield* currentReads).map((read) => read.visible),
        [false],
      );
      yield* TestClock.adjust("1 milli");
      assert.deepEqual(
        (yield* currentReads).map((read) => read.visible),
        [true],
      );
      // Start totals so its custom delay expires one second before the default.
      yield* TestClock.adjust("26600 millis");
      const totals = yield* Effect.sleep("5 seconds").pipe(
        withProgress("totals", {
          slowAfter: "2 seconds",
          message: "Adding up orders…",
        }),
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 second");
      assert.deepEqual(yield* slow, []);
      yield* TestClock.adjust("1 second");
      assert.deepEqual(yield* slow, ["totals"]);
      yield* TestClock.adjust("1 second");
      assert.deepEqual((yield* slow).sort(), ["records", "totals"]);
      const current = Option.getOrThrow(yield* Stream.runHead(notices));
      assert.deepEqual(
        current.map(({ message, elapsedSeconds }) => [message, elapsedSeconds]),
        [
          ["Loading records…", 30],
          ["Adding up orders…", 3],
        ],
      );
      const target = current.find((read) => read.label === "records");
      assert.ok(target);
      const cancel = yield* CancelRead.handler;
      yield* cancel({ id: target.id });
      assert.equal((yield* Effect.flip(Fiber.join(records)))._tag, "Cancelled");
      assert.deepEqual(yield* slow, ["totals"]);
      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(totals);
      assert.deepEqual(yield* slow, []);
    }).pipe(Effect.provide(progressLayer), Effect.provide(TestClock.layer())),
  );
});
