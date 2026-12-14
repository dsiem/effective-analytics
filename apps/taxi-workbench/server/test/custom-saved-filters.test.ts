import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SavedFilters from "@effective-analytics/workbench-core/saved-filters";
import { lakebaseFixture } from "./lakebase-fixture.js";

test("custom saved filters round-trip required filters, search their stored keys, and keep deletion retries independent of taxi filters", async () => {
  const alice = { id: "123", author: { name: "Alice", email: null } };
  const table = { schema: "order-ops", name: "saved queues" };
  const filters = Schema.Struct({
    depot: Schema.String,
    minimum: Schema.NumberFromString.check(Schema.isInt()),
    category: Schema.String,
  }).pipe(Schema.encodeKeys({ minimum: "min_units" }));

  await Effect.runPromise(
    Effect.gen(function* () {
      const { sql, savedFilters: taxi } = yield* lakebaseFixture;
      yield* SavedFilters.initializeTable(sql, table);
      const savedFilters = SavedFilters.make(sql, {
        table,
        filters,
        searchFields: ["depot", "min_units"],
      });
      const draft = {
        id: randomUUID(),
        title: "Late shipments",
        body: "",
        version: null,
        visibility: "shared" as const,
        filters: {
          depot: "South",
          minimum: 42,
          category: "glassware",
        } as const,
      };
      const tripFilter = yield* taxi.save(
        {
          ...draft,
          filters: { zip: "10001" },
        },
        alice,
      );
      const saved = yield* savedFilters.save(draft, alice);
      assert.deepEqual(saved.filters, draft.filters);
      assert.deepEqual(yield* savedFilters.save(draft, alice), saved);
      yield* SavedFilters.initializeTable(sql, table);
      assert.deepEqual(
        (yield* savedFilters.list({ q: "SOUTH 42" }, alice)).rows,
        [saved],
      );
      assert.deepEqual(
        (yield* savedFilters.list({ q: "glassware" }, alice)).rows,
        [],
      );
      assert.deepEqual(
        yield* sql`SELECT filters FROM "order-ops"."saved queues"`,
        [
          {
            filters: { depot: "South", min_units: "42", category: "glassware" },
          },
        ],
      );
      const pinned = yield* savedFilters.pin(
        saved.id,
        {
          pinned: true,
          version: saved.version,
        },
        alice,
      );
      assert.equal(
        (yield* Effect.flip(
          savedFilters.remove(saved.id, saved.version, alice),
        ))._tag,
        "SavedFilterConflict",
      );
      yield* savedFilters.remove(saved.id, pinned.version, alice);
      yield* savedFilters.remove(saved.id, pinned.version, alice);
      assert.equal(
        (yield* Effect.flip(savedFilters.save(draft, alice)))._tag,
        "SavedFilterNotFound",
      );
      assert.deepEqual((yield* savedFilters.list({}, alice)).rows, []);
      assert.deepEqual(
        yield* sql`SELECT filters FROM "order-ops"."saved queues"`,
        [{ filters: {} }],
      );
      assert.deepEqual((yield* taxi.list({}, alice)).rows, [tripFilter]);
    }).pipe(Effect.provide(Reactivity.layer), Effect.scoped),
  );
});
