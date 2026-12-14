import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Deferred, Effect, Fiber, Redacted, Schema } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import { lakehouse, workspace, Workspace } from "../src/index.js";
import { Lakebase, makeLakebaseQueryCache } from "../src/lakebase.js";
import { embeddedPostgres } from "./embedded-postgres.js";

const host = "https://workspace.example";
const headers = (id = "alice", token = "private-token") => ({
  "x-forwarded-user": id,
  "x-forwarded-access-token": token,
});
const viewer = (id = "alice", token = "private-token") =>
  workspace(host, "shop").asUser(headers(id, token));
const options = {
  namespace: "sales-v1",
  secret: Redacted.make("0123456789abcdef".repeat(2)),
  capacity: 16,
  timeToLive: "15 seconds",
  input: Schema.String,
  success: Schema.Int,
} as const;

const database = Effect.gen(function* () {
  const sql = yield* embeddedPostgres;
  for (const ddl of readFileSync(
    new URL("../src/query-cache.sql", import.meta.url),
    "utf8",
  ).split(";")) {
    if (ddl.trim()) yield* sql.unsafe(ddl);
  }
  return { sql, db: Lakebase.of({ use: (op) => op(sql) }) };
});

test("recreated caches restore typed successes only for the same scoped viewer, source and credential", () =>
  Effect.gen(function* () {
    const { sql, db } = yield* database;
    let calls = 0;
    const input = { region: "private-filter", after: 9007199254740993n };
    const make = (namespace: string = options.namespace) =>
      makeLakebaseQueryCache(
        (filter: typeof input) =>
          Workspace.use(({ principal }) =>
            Effect.sync(() => ({
              principal,
              after: filter.after,
              call: ++calls,
            })),
          ),
        {
          ...options,
          namespace,
          input: Schema.Struct({ region: Schema.String, after: Schema.BigInt }),
          success: Schema.Struct({
            principal: Schema.String,
            after: Schema.BigInt,
            call: Schema.Int,
          }),
        },
      ).pipe(Effect.provideService(Lakebase, db));
    const first = yield* (yield* make())
      .get(input)
      .pipe(Effect.provide(viewer()));
    assert.deepEqual(first, {
      principal: "user:alice",
      after: input.after,
      call: 1,
    });
    const cache = yield* make();
    assert.deepEqual(
      yield* cache
        .get({ after: input.after, region: input.region })
        .pipe(Effect.provide(viewer())),
      first,
    );
    const rows = yield* sql`SELECT * FROM public.effective_query_cache`;
    assert.equal(rows.length, 1);
    assert.doesNotMatch(
      JSON.stringify(rows),
      /alice|private-|sales-v1|0123456789abcdef|9007199254740993/,
    );
    const read = cache.get(input);
    const extra = { ...input, tenant: "private-tenant" };
    assert.equal(
      (yield* cache.get(extra).pipe(Effect.provide(viewer()), Effect.flip))
        ._tag,
      "ServiceUnavailable",
    );
    for (const layer of [
      viewer("bob"),
      viewer("alice", "rotated"),
      workspace(host, "other").asUser(headers()),
      workspace("https://elsewhere.example", "shop").asUser(headers()),
      workspace(host).asUser(headers()),
      workspace(host).asUser(headers()),
      workspace(host).asApp({ token: Redacted.make("app") }),
      workspace(host).asApp({ token: Redacted.make("app") }),
      ...["one", "two"].map((warehouseId) =>
        lakehouse({ host, warehouseId, cacheScope: "shop" }).asUser(headers()),
      ),
    ]) {
      const expected = calls + 1;
      assert.equal((yield* read.pipe(Effect.provide(layer))).call, expected);
    }
    const before = calls;
    yield* cache
      .get({ ...input, after: input.after + 1n })
      .pipe(Effect.provide(viewer()));
    yield* (yield* make("sales-v2")).get(input).pipe(Effect.provide(viewer()));
    assert.equal(calls, before + 2);
    assert.equal(
      (yield* read.pipe(Effect.provide(viewer("alice", "")), Effect.flip))._tag,
      "PermissionDenied",
    );
    yield* cache.invalidateAll;
    assert.equal(
      (yield* (yield* make("sales-v2"))
        .get(input)
        .pipe(Effect.provide(viewer()))).call,
      before + 2,
    );
  }).pipe(Effect.provide(Reactivity.layer), Effect.scoped, Effect.runPromise));

test("cold reads and refreshes share work across replicas, and invalidation fences old writers", () =>
  Effect.gen(function* () {
    const { db, sql } = yield* database;
    let calls = 0;
    for (const action of ["join", "invalidate", "clear", "expired"] as const) {
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const before = calls;
      const observed = yield* Deferred.make<void>();
      const make = makeLakebaseQueryCache(
        (_: string) =>
          Effect.gen(function* () {
            const call = ++calls;
            if (call === before + 1) {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(finish);
            }
            return call;
          }),
        options,
      );
      const leader = yield* make.pipe(Effect.provideService(Lakebase, db));
      const replica = yield* make.pipe(
        Effect.provideService(Lakebase, {
          use: (op) =>
            db
              .use(op)
              .pipe(Effect.tap(() => Deferred.succeed(observed, undefined))),
        }),
      );
      const old = yield* Effect.forkChild(leader.get(action));
      yield* Deferred.await(started);
      if (action === "join") {
        const follower = yield* Effect.forkChild(
          replica.get(action, { refresh: true }),
        );
        yield* Deferred.await(observed);
        assert.equal(calls, before + 1);
        yield* Deferred.succeed(finish, undefined);
        assert.equal(yield* Fiber.join(follower), before + 1);
      } else {
        if (action === "invalidate") yield* replica.invalidate(action);
        if (action === "clear") yield* replica.invalidateAll;
        if (action === "expired")
          yield* sql`UPDATE public.effective_query_cache SET expires_at = now() WHERE payload IS NULL`;
        assert.equal(yield* leader.get(action), before + 2);
        yield* Deferred.succeed(finish, undefined);
      }
      assert.equal(yield* Fiber.join(old), before + 1);
      assert.equal(
        yield* replica.get(action),
        action === "join" ? before + 1 : before + 2,
      );
    }
  }).pipe(
    Effect.provide([Reactivity.layer, viewer()]),
    Effect.scoped,
    Effect.runPromise,
  ));

test("last local cancellation releases the claim, surviving waiters keep it alive", () =>
  Effect.gen(function* () {
    const { db, sql } = yield* database;
    const started = yield* Deferred.make<void>();
    let calls = 0;
    let interrupted = 0;
    const observed = yield* Deferred.make<void>();
    const cache = yield* makeLakebaseQueryCache(
      (_: string) =>
        Effect.gen(function* () {
          if (++calls > 1) return calls;
          yield* Deferred.succeed(started, undefined);
          return yield* Effect.never;
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              interrupted++;
            }),
          ),
        ),
      options,
    ).pipe(
      Effect.provideService(Lakebase, {
        use: (op) =>
          db
            .use(op)
            .pipe(
              Effect.tap(() =>
                calls > 0 ? Deferred.succeed(observed, undefined) : Effect.void,
              ),
            ),
      }),
    );
    const first = yield* Effect.forkChild(cache.get("x"));
    yield* Deferred.await(started);
    const second = yield* Effect.forkChild(cache.get("x", { refresh: true }));
    yield* Deferred.await(observed);
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(first);
    assert.equal(interrupted, 0);
    yield* Fiber.interrupt(second);
    assert.equal(interrupted, 1);
    assert.deepEqual(
      yield* sql`SELECT * FROM public.effective_query_cache`,
      [],
    );
    assert.equal(yield* cache.get("x"), 2);
  }).pipe(
    Effect.provide([Reactivity.layer, viewer()]),
    Effect.scoped,
    Effect.runPromise,
  ));

test("fixed expiry, capacity, failed refresh, tamper rejection and zero TTL", () =>
  Effect.gen(function* () {
    const { sql, db } = yield* database;
    let calls = 0;
    const lookup = (_: string) =>
      Effect.suspend(() =>
        ++calls === 2 ? Effect.fail("denied") : Effect.succeed(calls),
      );
    const cache = yield* makeLakebaseQueryCache(lookup, {
      ...options,
      capacity: 1,
    }).pipe(Effect.provideService(Lakebase, db));
    const read = cache.get("x");
    assert.equal(yield* read, 1);
    const expiry = sql`SELECT expires_at FROM public.effective_query_cache`;
    const initial = yield* expiry;
    assert.equal(yield* read, 1);
    assert.deepEqual(yield* expiry, initial);
    assert.equal(
      yield* Effect.flip(cache.get("x", { refresh: true })),
      "denied",
    );
    assert.equal(yield* read, 3);
    yield* sql`UPDATE public.effective_query_cache SET expires_at = now()`;
    assert.equal(yield* read, 4);
    assert.equal(yield* cache.get("y"), 5);
    assert.equal((yield* expiry).length, 1);
    assert.equal(yield* read, 6);
    yield* sql`UPDATE public.effective_query_cache SET payload = 'invalid'`;
    assert.match(
      JSON.stringify(yield* Effect.flip(read)),
      /ServiceUnavailable/,
    );
    assert.equal(yield* cache.get("x", { refresh: true }), 7);
    yield* sql`DROP TABLE public.effective_query_cache`;
    assert.equal(
      (yield* Effect.flip(cache.invalidate("x")))._tag,
      "ServiceUnavailable",
    );
    assert.match(
      JSON.stringify(yield* Effect.flip(read)),
      /ServiceUnavailable/,
    );
    const uncached = yield* makeLakebaseQueryCache(lookup, {
      ...options,
      timeToLive: 0,
    }).pipe(Effect.provideService(Lakebase, db));
    assert.equal(yield* uncached.get("x"), 8);
    assert.equal(yield* uncached.get("x"), 9);
  }).pipe(
    Effect.provide([Reactivity.layer, viewer()]),
    Effect.scoped,
    Effect.runPromise,
  ));

test("moving an authentic ciphertext to a different principal is rejected", () =>
  Effect.gen(function* () {
    const { db, sql } = yield* database;
    const cache = yield* makeLakebaseQueryCache(
      (_: string) =>
        Workspace.use(({ principal }) => Effect.succeed(principal)),
      { ...options, success: Schema.String },
    ).pipe(Effect.provideService(Lakebase, db));
    const read = cache.get("x");
    assert.equal(yield* read.pipe(Effect.provide(viewer())), "user:alice");
    const [alice] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM public.effective_query_cache`;
    assert.equal(yield* read.pipe(Effect.provide(viewer("bob"))), "user:bob");
    yield* sql`UPDATE public.effective_query_cache SET payload = ${alice!.payload}`;
    assert.equal(
      (yield* read.pipe(Effect.provide(viewer("bob")), Effect.flip))._tag,
      "ServiceUnavailable",
    );
    assert.equal(yield* read.pipe(Effect.provide(viewer())), "user:alice");
  }).pipe(Effect.provide(Reactivity.layer), Effect.scoped, Effect.runPromise));

test("replicas racing for a cold key share one read per principal and credential", () =>
  Effect.gen(function* () {
    const { db } = yield* database;
    let calls = 0;
    const make = makeLakebaseQueryCache(
      (_: string) =>
        Workspace.use(({ principal }) =>
          Effect.sync(() => ({ principal, call: ++calls })),
        ),
      {
        ...options,
        success: Schema.Struct({ principal: Schema.String, call: Schema.Int }),
      },
    ).pipe(Effect.provideService(Lakebase, db));
    const replicas = yield* Effect.all([make, make, make]);
    const read = (user: string, token: string) =>
      Effect.all(
        replicas.map((cache) =>
          cache.get("x").pipe(Effect.provide(viewer(user, token))),
        ),
        { concurrency: "unbounded" },
      );
    const groups = yield* Effect.all(
      [read("alice", "one"), read("alice", "two"), read("bob", "one")],
      { concurrency: "unbounded" },
    );
    assert.equal(calls, 3);
    for (const group of groups)
      assert.deepEqual(group, [group[0], group[0], group[0]]);
    assert.deepEqual(
      groups.map((group) => group[0]!.principal),
      ["user:alice", "user:alice", "user:bob"],
    );
    assert.notEqual(groups[0][0]!.call, groups[1][0]!.call);
  }).pipe(Effect.provide(Reactivity.layer), Effect.scoped, Effect.runPromise));
