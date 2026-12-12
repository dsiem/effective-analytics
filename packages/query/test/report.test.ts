import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Fiber } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { Report } from "@effective-analytics/query";

const policy = {
  planTTL: "5 minutes",
  results: { capacity: 1, ttl: "1 minute" },
} as const;

test("lazy plans and results expire separately and stay local to each report", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let plans = 0;
      let reads = 0;
      const prepare = Effect.sync(() => {
        const plan = ++plans;
        return ({ id }: { id: string }) =>
          Effect.sync(() => [plan, ++reads, id]);
      });
      const read = yield* Report.cached(prepare, policy);
      const other = yield* Report.cached(prepare, policy);
      assert.equal(plans, 0);
      const input = { id: "A" };
      assert.deepEqual(yield* read(input), [1, 1, "A"]);
      assert.deepEqual(yield* read({ ...input }), [1, 1, "A"]);
      assert.deepEqual(yield* other(input), [2, 2, "A"]);
      yield* TestClock.adjust("1 minute");
      assert.deepEqual(yield* read(input), [1, 3, "A"]);
      assert.deepEqual(yield* read({ id: "B" }), [1, 4, "B"]);
      assert.deepEqual(yield* read(input), [1, 5, "A"]);
      yield* TestClock.adjust("239 seconds");
      assert.deepEqual(yield* read(input), [1, 6, "A"]);
      yield* TestClock.adjust("1 second");
      assert.deepEqual(yield* read(input), [3, 7, "A"]);
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("neither failed preparation nor failed reads are replayed or retained", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let plans = 0;
      let reads = 0;
      const read = yield* Report.cached(
        Effect.gen(function* () {
          if (++plans === 1) return yield* Effect.fail("catalog");
          return (id: number) =>
            Effect.suspend(() =>
              ++reads === 1 ? Effect.fail("query") : Effect.succeed(id),
            );
        }),
        policy,
      );
      assert.equal(yield* Effect.flip(read(7)), "catalog");
      assert.equal(yield* Effect.flip(read(7)), "query");
      assert.equal(yield* read(7), 7);
      assert.deepEqual([plans, reads], [2, 2]);
    }),
  ));

test("waiters share in-flight work through eviction, only the last interrupt cancels it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      let reads = 0;
      let interrupted = 0;
      const read = yield* Report.cached(
        Effect.succeed((id: number) =>
          Effect.gen(function* () {
            if (id !== 1 || ++reads > 1) return id;
            yield* Deferred.succeed(started, undefined);
            return yield* Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  interrupted++;
                }),
              ),
            );
          }),
        ),
        policy,
      );
      const first = yield* Effect.forkChild(read(1));
      yield* Deferred.await(started);
      assert.equal(yield* read(2), 2);
      const second = yield* Effect.forkChild(read(1), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(first);
      assert.deepEqual([reads, interrupted], [1, 0]);
      yield* Fiber.interrupt(second);
      assert.deepEqual([reads, interrupted], [1, 1]);
      assert.equal(yield* read(1), 1);
      assert.equal(reads, 2);
    }),
  ));

test("a refreshed plan never joins a pending read from the previous plan", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      let plans = 0;
      const read = yield* Report.cached(
        Effect.sync(() => {
          const plan = ++plans;
          return (id: string) =>
            Effect.gen(function* () {
              if (plan === 1) {
                yield* Deferred.succeed(started, undefined);
                yield* Deferred.await(finish);
              }
              return [plan, id];
            });
        }),
        policy,
      );
      const first = yield* Effect.forkChild(read("A"));
      yield* Deferred.await(started);
      yield* TestClock.adjust("5 minutes");
      assert.deepEqual(yield* read("A"), [2, "A"]);
      yield* Deferred.succeed(finish, undefined);
      assert.deepEqual(yield* Fiber.join(first), [1, "A"]);
      assert.deepEqual(yield* read("A"), [2, "A"]);
    }).pipe(Effect.provide(TestClock.layer())),
  ));

test("custom readers keep their own default arguments", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const read = yield* Report.cached(
        Effect.succeed((region = "global") =>
          Effect.succeed(region.toUpperCase()),
        ),
        policy,
      );
      assert.equal(yield* read(), "GLOBAL");
      assert.equal(yield* read(undefined), "GLOBAL");
      assert.equal(yield* read("eu"), "EU");
    }),
  ));
