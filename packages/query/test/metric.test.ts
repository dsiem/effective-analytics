import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema, SchemaGetter } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { Scalar, Read, metricView } from "@effective-analytics/query";
import { metric } from "@effective-analytics/query/databricks";
import { warehouse } from "./metric-warehouse.js";

const sales = metricView({
  dimensions: { region: Scalar.text },
  measures: { orders: Scalar.int8 },
}).select({
  dimensions: ["region"],
  measures: ["orders"],
  filters: { regions: { field: "region", op: "in" } },
});
const ranked = metric(sales, { from: ["main", "store", "sales"] });

test("a standalone metric read uses its caller's SQL service and retains SQL failures", async () => {
  const { sql, calls } = warehouse([
    { region: "West", orders: "9007199254740993" },
  ]);
  const query = ranked.all({ filters: { regions: ["West"] }, limit: 1 });
  const rows = await Effect.runPromise(
    query.pipe(Effect.provideService(SqlClient, sql)),
  );
  assert.deepEqual(rows, [{ region: "West", orders: 9007199254740993n }]);
  assert.deepEqual(
    calls[0]?.parameters.map((p) => p.value),
    ["West", "1"],
  );
  const error = await Effect.runPromise(
    Effect.flip(query).pipe(
      Effect.provideService(SqlClient, warehouse([], 403).sql),
    ),
  );
  assert.equal(error._tag, "SqlError");
  assert.equal(error.reason._tag, "AuthorizationError");
});

test("standalone metric validation rejects invalid limits, filters, and ranking before executing SQL", async () => {
  const { sql, calls } = warehouse([]);
  for (const payload of [
    { limit: 1001 },
    { limit: 1.5 },
    { filters: { regions: ["a"], extra: true } },
    { orderBy: { field: "other", direction: "desc" } },
  ]) {
    // Exercise the runtime boundary for untyped consumers.
    const error = await Effect.runPromise(
      Effect.flip(ranked.all(payload as typeof sales.input.Type)).pipe(
        Effect.provideService(SqlClient, sql),
      ),
    );
    assert.equal(error._tag, "ExecutionError");
    assert.equal(error.reason, "Input");
  }
  assert.deepEqual(calls, []);
});

test("a standalone custom statement decodes its result without exposing driver columns", async () => {
  const lookup = Read.sql(
    {
      input: Schema.Struct({ id: Schema.Int }),
      row: Schema.Struct({ count: Schema.BigIntFromString }),
    },
    (sql, { id }) => sql`SELECT count FROM items WHERE id = ${id}`,
  );
  const { sql, calls } = warehouse([
    { count: "9007199254740993", other: "internal" },
  ]);
  const error = await Effect.runPromise(
    Effect.flip(lookup.all({ id: 1.5 })).pipe(
      Effect.provideService(SqlClient, sql),
    ),
  );
  assert.equal(error._tag, "SchemaError");
  assert.deepEqual(calls, []);
  assert.deepEqual(
    await Effect.runPromise(
      lookup.all({ id: 1 }).pipe(Effect.provideService(SqlClient, sql)),
    ),
    [{ count: 9007199254740993n }],
  );
});

test("standalone reads enforce the declared filter and row budget without a server", async () => {
  const source = metricView({
    dimensions: { day: Scalar.date },
    measures: { total: Scalar.int8 },
  });
  const selection = {
    dimensions: [],
    measures: ["total"],
    filters: { day: { field: "day", op: "eq", required: true } },
  } as const;
  for (const maxRows of [0, 1001, 1.5])
    assert.throws(() => source.select({ ...selection, maxRows }), /maxRows/);
  const daily = source.select({ ...selection, maxRows: 5 });
  const read = metric(daily, { from: ["main", "store", "sales"] });
  const { sql, calls } = warehouse([]);
  for (const input of [{}, { filters: { day: "2026-01-01" }, limit: 6 }]) {
    const failure = await Effect.runPromise(
      Effect.flip(read.all(input as typeof daily.input.Type)).pipe(
        Effect.provideService(SqlClient, sql),
      ),
    );
    assert.equal(failure._tag, "ExecutionError");
  }
  assert.deepEqual(calls, []);
});

test("list membership deduplicates storage values after applying the dimension codec", async () => {
  const region = Scalar.make(
    "text",
    Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((value) => value.toLowerCase()),
        encode: SchemaGetter.transform((value) => value.toUpperCase()),
      }),
    ),
  );
  const selection = metricView({
    dimensions: { region },
    measures: { orders: Scalar.int8 },
  }).select({
    dimensions: [],
    measures: ["orders"],
    filters: { regions: { field: "region", op: "in" } },
  });
  const read = metric(selection, { from: ["main", "store", "sales"] });
  const { sql, calls } = warehouse([]);
  await Effect.runPromise(
    read
      .all({ filters: { regions: ["west", "WEST", "east"] } })
      .pipe(Effect.provideService(SqlClient, sql)),
  );
  assert.deepEqual(
    calls[0]?.parameters.map((p) => p.value),
    ["WEST", "EAST", "100"],
  );
});

test("custom SQL rejects the same empty schema traps as HTTP", () => {
  assert.throws(
    () =>
      Read.sql(
        { input: Schema.Struct({}), row: Schema.Struct({ id: Schema.Int }) },
        (sql) => sql`SELECT 1 AS id`,
      ),
    /empty payload/,
  );
  assert.throws(
    () =>
      Read.sql(
        { input: Schema.String, row: Schema.Struct({}) },
        (sql) => sql`SELECT 1 AS id`,
      ),
    /at least one declared row column/,
  );
});
