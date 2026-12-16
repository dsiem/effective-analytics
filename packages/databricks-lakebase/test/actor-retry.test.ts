import assert from "node:assert/strict";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Cause, Clock, Effect, Exit, Fiber } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import {
  AuthorizationError,
  ConnectionError,
  DeadlockError,
  SerializationError,
  SqlError,
  UniqueViolation,
} from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";
import { permissionDenied } from "@effective-analytics/databricks-workspace";
import { LakebaseSql, withActor, withActorRetry } from "../src/postgres.js";

const alice = { workspaceId: "one", actorId: "alice" };
const cause = new Error("synthetic");
const conflict = new SqlError({ reason: new SerializationError({ cause }) });
const disconnected = new SqlError({ reason: new ConnectionError({ cause }) });

// Exercise Effect's transaction boundary with controllable COMMIT outcomes.
const fixture = (commitError?: SqlError) =>
  Effect.gen(function* () {
    const events: unknown[] = [];
    const unused = () => assert.fail("unexpected driver operation");
    const connection: Connection = {
      execute: (_, params) =>
        Effect.sync(() => {
          events.push(params);
          return [];
        }),
      executeUnprepared: (statement) =>
        Effect.suspend(() => {
          events.push(statement);
          return statement === "COMMIT" && commitError
            ? Effect.fail(commitError)
            : Effect.succeed([]);
        }),
      executeRaw: unused,
      executeValues: unused,
      executeValuesUnprepared: unused,
      executeStream: unused,
    };
    const sql = yield* SqlClient.make({
      driver: "pg",
      spanAttributes: [],
      compiler: PgClient.makeCompiler(),
      acquirer: Effect.succeed(connection),
    });
    const provide = Effect.provideService(LakebaseSql, { use: (f) => f(sql) });
    return { events, provide };
  });

test("retries release the transaction, back off and bind the original identity", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { events, provide } = yield* fixture();
      const actor = { ...alice };
      const times: number[] = [];
      const operation = Effect.gen(function* () {
        times.push(yield* Clock.currentTimeMillis);
        actor.actorId = "bob";
        if (times.length === 1) return yield* conflict;
        if (times.length < 4)
          return yield* new SqlError({ reason: new DeadlockError({ cause }) });
        return "done";
      });
      const fiber = yield* Effect.forkChild(
        withActorRetry(actor, operation, {
          maxRetries: 3,
          initialDelayMs: 10,
          maxDelayMs: 25,
        }).pipe(provide),
      );
      yield* TestClock.adjust(9);
      const rollback = ["BEGIN", ["one", "alice"], "ROLLBACK"];
      assert.deepEqual(events, rollback);
      yield* TestClock.adjust(46);
      assert.equal(yield* Fiber.join(fiber), "done");
      assert.deepEqual(times, [0, 10, 30, 55]);
      assert.deepEqual(events, [
        ...rollback,
        ...rollback,
        ...rollback,
        "BEGIN",
        ["one", "alice"],
        "COMMIT",
      ]);
    }).pipe(Effect.provide([Reactivity.layer, TestClock.layer()])),
  );
});

test("retry budget, single-attempt mode and interruption during backoff", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { events, provide } = yield* fixture();
      const run = withActorRetry(alice, Effect.fail(conflict)).pipe(provide);
      const fiber = yield* Effect.forkChild(Effect.flip(run));
      yield* TestClock.adjust(30);
      assert.equal(yield* Fiber.join(fiber), conflict);
      assert.equal(events.filter((e) => e === "BEGIN").length, 3);

      yield* Effect.flip(withActor(alice, Effect.fail(conflict)).pipe(provide));
      yield* Effect.flip(
        withActorRetry(alice, Effect.fail(conflict), { maxRetries: 0 }).pipe(
          provide,
        ),
      );
      const interrupted = yield* Effect.forkChild(run);
      yield* TestClock.adjust(1);
      yield* Fiber.interrupt(interrupted);
      const exit = yield* Fiber.await(interrupted);
      assert.ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
      yield* TestClock.adjust(1000);
      assert.equal(events.filter((e) => e === "BEGIN").length, 6);
    }).pipe(Effect.provide([Reactivity.layer, TestClock.layer()])),
  );
});

test("ambiguous commit, domain errors and mixed causes never replay", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const commit = yield* fixture(disconnected);
      assert.equal(
        yield* Effect.flip(
          withActorRetry(alice, Effect.void).pipe(commit.provide),
        ),
        disconnected,
      );
      assert.deepEqual(commit.events, ["BEGIN", ["one", "alice"], "COMMIT"]);
      const failures: Cause.Cause<unknown>[] = [
        Cause.fail(permissionDenied("denied")),
        Cause.fail(new SqlError({ reason: new AuthorizationError({ cause }) })),
        Cause.fail(
          new SqlError({
            reason: new UniqueViolation({ cause, constraint: "pk" }),
          }),
        ),
        Cause.fail({
          _tag: "SqlError",
          reason: { _tag: "SerializationError" },
        }),
        Cause.combine(Cause.fail(conflict), Cause.fail(disconnected)),
        Cause.combine(Cause.fail(conflict), Cause.die(cause)),
        Cause.combine(Cause.fail(conflict), Cause.interrupt(1)),
      ];
      for (const failure of failures) {
        // Compare with the transaction driver's own handling of compound causes.
        const baseline = yield* fixture();
        const single = yield* Effect.exit(
          withActor(alice, Effect.failCause(failure)).pipe(baseline.provide),
        );
        const { provide, events } = yield* fixture();
        const exit = yield* Effect.exit(
          withActorRetry(alice, Effect.failCause(failure)).pipe(provide),
        );
        assert.ok(Exit.isFailure(exit) && Exit.isFailure(single));
        assert.deepEqual(exit.cause.reasons, single.cause.reasons);
        assert.deepEqual(events, ["BEGIN", ["one", "alice"], "ROLLBACK"]);
      }
    }).pipe(Effect.provide(Reactivity.layer)),
  );
});

test("invalid retry limits fail before checkout", async () => {
  for (const options of [
    { maxRetries: -1 },
    { maxRetries: 1.5 },
    { maxRetries: Infinity },
    { initialDelayMs: 0 },
    { initialDelayMs: NaN },
    { maxDelayMs: 2_147_483_648 },
    { initialDelayMs: 20, maxDelayMs: 10 },
  ]) {
    const error = await Effect.runPromise(
      withActorRetry(alice, Effect.void, options).pipe(
        Effect.provideService(LakebaseSql, {
          use: () => Effect.die("unexpected checkout"),
        }),
        Effect.flip,
      ),
    );
    assert.equal(error._tag, "ActorTransactionError");
    assert.equal(error.reason, "InvalidRetryOptions");
  }
});
