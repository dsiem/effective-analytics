import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Option, Schema } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import {
  actorMethod,
  LakebaseSql,
  withActor,
} from "@effective-analytics/databricks-lakebase/postgres";
import { embeddedPostgres } from "./embedded-postgres.js";

const alice = { workspaceId: "one", actorId: "alice" };
const output = Schema.Struct({ id: Schema.FiniteFromString });
const one = actorMethod("public", "items", { output, cardinality: "one" });
const optional = actorMethod("public", "items", {
  output,
  cardinality: "optional",
});
const many = actorMethod("public", "items", { output, cardinality: "many" });

test("actor methods enforce row counts and decode every row before commit", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* embeddedPostgres;
      yield* sql`CREATE TABLE calls (label text)`;
      yield* sql`CREATE FUNCTION public.items(label text, second text)
        RETURNS TABLE(id text, extra text) LANGUAGE sql AS $$
          INSERT INTO calls VALUES ($1);
          SELECT value, 'unrequested' FROM (VALUES ($1), ($2)) AS items(value)
          WHERE value IS NOT NULL
        $$`;
      const run = Effect.gen(function* () {
        assert.deepEqual(yield* withActor(alice, one("1", null)), { id: 1 });
        assert.deepEqual(
          yield* withActor(alice, optional(null, null)),
          Option.none(),
        );
        assert.deepEqual(
          yield* withActor(alice, optional("2", null)),
          Option.some({ id: 2 }),
        );
        assert.deepEqual(yield* withActor(alice, many(null, null)), []);
        assert.deepEqual(yield* withActor(alice, many("3", "4")), [
          { id: 3 },
          { id: 4 },
        ]);

        for (const invalid of [
          Effect.asVoid(one(null, null)),
          Effect.asVoid(one("5", "6")),
          Effect.asVoid(optional("7", "8")),
        ]) {
          const error = yield* Effect.flip(withActor(alice, invalid));
          assert.equal(error._tag, "ActorMethodResultError");
          assert.equal(error.reason, "UnexpectedRowCount");
        }
        const invalid = yield* Effect.flip(
          withActor(alice, many("9", "private-value")),
        );
        assert.equal(invalid._tag, "ActorMethodResultError");
        assert.equal(invalid.reason, "InvalidRow");
        assert.doesNotMatch(JSON.stringify(invalid), /private-value/);
        const item = actorMethod("public", "items", {
          input: Schema.Tuple([Schema.FiniteFromString, Schema.Null]),
          output,
          cardinality: "one",
        });
        // The first insert must roll back when a later argument fails validation.
        const badInput = yield* Effect.flip(
          withActor(
            alice,
            Effect.andThen(item(10, null), item(Number.NaN, null)),
          ),
        );
        assert.equal(badInput._tag, "ActorMethodInputError");

        const forbidden = actorMethod("pg_catalog", "set_config", {
          output,
          cardinality: "one",
        });
        const error = yield* Effect.flip(
          withActor(alice, forbidden("ea.actor_id", "bob", false)),
        );
        assert.equal(error._tag, "ActorTransactionError");
        assert.equal(error.reason, "InvalidMethod");
      });
      yield* Effect.provideService(run, LakebaseSql, { use: (f) => f(sql) });
      assert.deepEqual(yield* sql`SELECT count(*)::int AS n FROM calls`, [
        { n: 5 },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
  );
});
