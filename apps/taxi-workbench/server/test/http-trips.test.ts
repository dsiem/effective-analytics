import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Stream } from "effect";
import { operation, fixture } from "./http-fixture.js";

test("trip refinements round-trip as a single validated query parameter", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  const refine = JSON.stringify({
    match: "any",
    filters: [
      { field: "fare", op: "gte", values: ["1.25e+1"] },
      {
        field: "pickup_zip",
        op: "in",
        values: ["01001", "Unknown"],
        disabled: true,
      },
    ],
    sorts: [{ field: "fare", direction: "asc" }],
  });
  await Effect.runPromise(
    client.analytics.trips({ query: { refine } }).pipe(Effect.scoped),
  );
  assert.deepEqual(calls, [["trips", { refine }]]);
});

test("trip refinements reject invalid fields, operators, values and sizes before reaching the warehouse", async (t) => {
  const { app, calls } = fixture();
  t.after(app.dispose);
  const fare = { field: "fare", op: "eq", values: ["10"] };
  const sort = { field: "duration", direction: "asc" };
  const invalid = [
    { match: "none" },
    { sorts: [sort, sort] },
    { sorts: [{ ...sort, direction: "ASC NULLS FIRST; --" }] },
    { sorts: [{ ...sort, field: "trip_id" }] },
    { filters: Array(13).fill(fare) },
    { filters: [{ ...fare, disabled: "true" }] },
    { filters: [{ ...fare, disabled: true, values: ["invalid"] }] },
    { filters: [{ ...fare, op: "contains" }] },
    { filters: [{ ...fare, values: ["NaN"] }] },
    { filters: [{ ...fare, op: "between", values: ["11", "10"] }] },
    { filters: [{ ...fare, op: "between" }] },
    { filters: [{ field: "pickup_at", op: "eq", values: ["2016-02-30"] }] },
    { filters: [{ field: "pickup_zip", op: "in", values: [] }] },
    {
      filters: [
        { field: "pickup_zip", op: "in", values: Array(51).fill("10001") },
      ],
    },
  ];
  for (const refine of [
    "{",
    ...invalid.map((values) =>
      JSON.stringify({ match: "all", filters: [], sorts: [], ...values }),
    ),
  ]) {
    const response = await app.handler(
      new Request(
        "http://local.test/api/trips?" + new URLSearchParams({ refine }),
      ),
    );
    assert.equal(response.status, 400, refine);
  }
  assert.deepEqual(calls, []);
});

test("generated CSV endpoint decodes attachment headers and streams bytes", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  const params = { ...operation, attachmentId: "query" };
  await Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* client.genie.downloadCsv({
        params,
        payload: {},
      });
      assert.equal(
        result.headers["content-disposition"],
        'attachment; filename="genie-results.csv"',
      );
      assert.equal(result.headers["x-content-type-options"], "nosniff");
      const chunks = yield* Stream.runCollect(result.body);
      assert.equal(Buffer.concat(chunks).toString(), "count\r\n10\r\n");
    }).pipe(Effect.scoped),
  );
  assert.deepEqual(calls, [["downloadCsv", params]]);
});

test("missing trip details return a typed 404", async (t) => {
  const { app, client } = fixture();
  t.after(app.dispose);
  const response = await app.handler(
    new Request("http://local.test/api/trip-details?tripId=missing"),
  );
  assert.equal(response.status, 404);
  assert.deepEqual(
    await Effect.runPromise(
      Effect.flip(
        client.analytics.tripDetails({ query: { tripId: "missing" } }),
      ),
    ),
    { error: { code: "trip_not_found", message: "Trip not found" } },
  );
});

test("the previous trip stream URL is no longer registered", async (t) => {
  const { app } = fixture();
  t.after(app.dispose);
  const response = await app.handler(
    new Request("http://local.test/api/trip-preview"),
  );
  assert.equal(response.status, 404);
});
