import assert from "node:assert/strict";
import { test } from "node:test";
import { Cause, Effect, Exit } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import {
  type ActorTransaction,
  actorMethod,
  LakebaseSql,
  withActor,
} from "@effective-analytics/databricks-lakebase/postgres";
import { embeddedPostgres } from "./embedded-postgres.js";

const alice = { workspaceId: "workspace-1", actorId: "alice" };
const bob = { workspaceId: "workspace-2", actorId: "bob" };
const record = actorMethod("public", "record_actor");

test("actor operations bind before the first query and clear on commit, failure and interruption", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* sql`CREATE TABLE calls (label text)`;
      yield* sql`CREATE FUNCTION public.record_actor(value text)
      RETURNS TABLE(workspace text, actor text, label text) LANGUAGE sql AS $$
        INSERT INTO calls VALUES (value)
        RETURNING nullif(current_setting('ea.workspace_id', true), ''),
                  nullif(current_setting('ea.actor_id', true), ''), calls.label
      $$`;
      const clean = sql`SELECT nullif(current_setting('ea.workspace_id', true), '') AS workspace,
                        nullif(current_setting('ea.actor_id', true), '') AS actor`;
      const run = Effect.gen(function* () {
        const captured = yield* withActor(
          alice,
          Effect.context<ActorTransaction>(),
        );
        const expired = yield* Effect.flip(
          Effect.provideContext(record("expired"), captured),
        );
        assert.equal(expired._tag, "SqlError");
        const label = "it's a parameter";
        assert.deepEqual(yield* withActor(alice, record(label)), [
          { workspace: "workspace-1", actor: "alice", label },
        ]);
        assert.deepEqual(yield* clean, [{ workspace: null, actor: null }]);
        const failed = yield* Effect.flip(
          withActor(
            alice,
            Effect.andThen(record("failed"), Effect.fail("stop")),
          ),
        );
        assert.equal(failed, "stop");
        assert.deepEqual(yield* clean, [{ workspace: null, actor: null }]);
        const interrupted = yield* Effect.exit(
          withActor(
            alice,
            Effect.andThen(record("interrupted"), Effect.interrupt),
          ),
        );
        assert.ok(
          Exit.isFailure(interrupted) && Cause.hasInterrupts(interrupted.cause),
        );
        assert.deepEqual(yield* clean, [{ workspace: null, actor: null }]);

        let attempt = 0;
        const result = yield* withActor(
          bob,
          Effect.gen(function* () {
            const rows = yield* record("retried");
            assert.deepEqual(rows, [
              { workspace: "workspace-2", actor: "bob", label: "retried" },
            ]);
            if (++attempt === 1) return yield* Effect.fail("retry");
            return rows;
          }),
        ).pipe(Effect.retry({ times: 1 }));
        assert.equal(result.length, 1);
        assert.equal(attempt, 2);
        assert.deepEqual(yield* clean, [{ workspace: null, actor: null }]);
        assert.deepEqual(yield* sql`SELECT label FROM calls ORDER BY label`, [
          { label },
          { label: "retried" },
        ]);

        for (const nested of [
          withActor(alice, withActor(bob, record("switch"))),
          sql.withTransaction(withActor(alice, record("ambient"))),
        ]) {
          const error = yield* Effect.flip(nested);
          assert.equal(error._tag, "ActorTransactionError");
          assert.equal(error.reason, "NestedTransaction");
        }
        const invalid = yield* Effect.flip(
          withActor(
            alice,
            actorMethod("pg_catalog", "set_config")(
              "ea.actor_id",
              "bob",
              false,
            ),
          ),
        );
        assert.equal(invalid._tag, "ActorTransactionError");
        assert.equal(invalid.reason, "InvalidMethod");
        assert.deepEqual(yield* sql`SELECT label FROM calls ORDER BY label`, [
          { label },
          { label: "retried" },
        ]);
      });
      yield* Effect.provideService(run, LakebaseSql, { use: (f) => f(sql) });
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
  );
});
