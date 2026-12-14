import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Fiber, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { makeQueryCache, workspace, Workspace } from "../src/index.js";

const host = "https://workspace.example";
const lake = workspace(host);
const headers = (id: string, token = "viewer-token") => ({
  "x-forwarded-user": id,
  "x-forwarded-access-token": token,
});
const alice = lake.asUser(headers("alice"));
const bob = lake.asUser(headers("bob"));

test("keys isolate principals, credentials, workspaces, reports and typed inputs", () =>
  Effect.gen(function* () {
    let calls = 0;
    const make = makeQueryCache(
      (_: { group: string; after: bigint }) =>
        Workspace.use(({ principal }) =>
          Effect.sync(() => ({ principal, call: ++calls })),
        ),
      { capacity: 16, timeToLive: "1 minute" },
    );
    const cache = yield* make;
    const input = { group: "all", after: 9007199254740992n };
    const read = cache.get(input);
    const first = yield* read.pipe(Effect.provide(alice));
    assert.deepEqual(first, { principal: "user:alice", call: 1 });
    assert.deepEqual(
      yield* cache
        .get({ after: input.after, group: "all" })
        .pipe(Effect.provide(lake.asUser(headers("alice")))),
      first,
    );
    assert.equal((yield* read.pipe(Effect.provide(bob))).principal, "user:bob");
    for (const layer of [
      lake.asUser(headers("alice", "different-scope")),
      workspace(host).asUser(headers("alice")),
      workspace("https://other.example").asUser(headers("alice")),
    ]) {
      const before = calls;
      assert.equal((yield* read.pipe(Effect.provide(layer))).call, before + 1);
    }
    const before = calls;
    yield* cache
      .get({ ...input, after: input.after + 1n })
      .pipe(Effect.provide(alice));
    yield* (yield* make).get(input).pipe(Effect.provide(alice));
    assert.equal(calls, before + 2);
    for (const token of ["one", "two"]) {
      const count = calls;
      const pair = yield* Effect.all([read, read]).pipe(
        Effect.provide(lake.asApp({ token: Redacted.make(token) })),
      );
      assert.deepEqual(pair[0], { principal: "app", call: count + 1 });
      assert.deepEqual(pair[0], pair[1]);
    }
    const denied = yield* read.pipe(
      Effect.provide(lake.asUser(headers("alice", ""))),
      Effect.flip,
    );
    assert.equal(denied._tag, "PermissionDenied");
  }).pipe(Effect.runPromise));

test("deduplicate only while pending by default and cancel when the last caller leaves", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    let starts = 0;
    let cancelled = 0;
    const cache = yield* makeQueryCache(
      (_: string) =>
        Effect.gen(function* () {
          const id = ++starts;
          yield* Deferred.await(gate);
          return id;
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              cancelled++;
            }),
          ),
        ),
      { capacity: 1 },
    );
    const read = cache.get("orders");
    const start = () => Effect.forkChild(read, { startImmediately: true });
    const first = yield* start();
    const second = yield* start();
    assert.equal(starts, 1);
    yield* Fiber.interrupt(first);
    assert.equal(cancelled, 0);
    yield* Fiber.interrupt(second);
    assert.equal(cancelled, 1);
    yield* Deferred.succeed(gate, undefined);
    assert.equal(yield* read, 2);
    assert.equal(yield* read, 3);
  }).pipe(Effect.provide(alice), Effect.runPromise));

test("capacity pressure cannot split an active read or cancel a surviving waiter", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    let calls = 0;
    const cache = yield* makeQueryCache(
      (id: number) =>
        Effect.gen(function* () {
          const call = ++calls;
          if (id === 1) yield* Deferred.await(gate);
          return call;
        }),
      { capacity: 1, timeToLive: "1 minute" },
    );
    const first = yield* Effect.forkChild(cache.get(1), {
      startImmediately: true,
    });
    assert.equal(yield* cache.get(2), 2);
    const other = yield* Effect.forkChild(cache.get(1, { refresh: true }), {
      startImmediately: true,
    });
    yield* Fiber.interrupt(first);
    yield* Deferred.succeed(gate, undefined);
    assert.equal(yield* Fiber.join(other), 1);
    assert.equal(yield* cache.get(1), 1);
    assert.equal(yield* cache.get(2), 3);
  }).pipe(Effect.provide(alice), Effect.runPromise));

test("a failed refresh drops the old value and only success starts a fixed TTL", () =>
  Effect.gen(function* () {
    let attempts = 0;
    const cache = yield* makeQueryCache(
      (_: string) =>
        Effect.suspend(() =>
          ++attempts === 2 ? Effect.fail("denied") : Effect.succeed(attempts),
        ),
      { capacity: 4, timeToLive: "10 seconds" },
    );
    const read = cache.get("payroll");
    assert.equal(yield* read, 1);
    assert.equal(
      yield* Effect.flip(cache.get("payroll", { refresh: true })),
      "denied",
    );
    assert.equal(yield* read, 3);
    yield* TestClock.adjust("9 seconds");
    assert.equal(yield* read, 3);
    yield* TestClock.adjust("1 second");
    assert.equal(yield* read, 4);
  }).pipe(Effect.provide([alice, TestClock.layer()]), Effect.runPromise));

test("invalidation detaches pending reads without letting old results replace new ones", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>();
    let calls = 0;
    const cache = yield* makeQueryCache(
      (_: string) =>
        Effect.gen(function* () {
          const call = ++calls;
          if (call === 1) yield* Deferred.await(gate);
          return call;
        }),
      { capacity: 4, timeToLive: "1 minute" },
    );
    const read = cache.get("orders");
    const first = yield* Effect.forkChild(read, { startImmediately: true });
    assert.equal(yield* read.pipe(Effect.provide(bob)), 2);
    yield* cache.invalidate("orders");
    assert.equal(yield* read, 3);
    yield* Deferred.succeed(gate, undefined);
    assert.equal(yield* Fiber.join(first), 1);
    assert.equal(yield* read, 3);
    assert.equal(yield* read.pipe(Effect.provide(bob)), 2);
    yield* cache.invalidateAll;
    assert.equal(yield* read.pipe(Effect.provide(bob)), 4);
    assert.equal(yield* read, 5);
  }).pipe(Effect.provide(alice), Effect.runPromise));
