import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { savedFilter, trip, tripSummary, fixture } from "./http-fixture.js";

test("comments posted before trip details load round-trip through the HTTP reader", async (t) => {
  const history = {
    rows: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        trip: tripSummary,
        body: "Earlier note",
        author: null,
        created_at: "2026-11-14T10:00:00Z",
      },
    ],
    nextCursor: null,
  };
  const { app, client } = fixture(history);
  t.after(app.dispose);
  assert.deepEqual(
    await Effect.runPromise(
      client.tripComments
        .list({ query: { tripId: trip.trip_id } })
        .pipe(Effect.scoped),
    ),
    history,
  );
});

test("non-finite comment measures are rejected before storage", async (t) => {
  const { app, calls } = fixture();
  t.after(app.dispose);
  for (const [field, value] of [
    ["distance", "Infinity"],
    ["duration", "-Infinity"],
    ["fare", "NaN"],
    ["distance", null],
  ] as const) {
    const response = await app.handler(
      new Request("http://local.test/api/trip-comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "00000000-0000-4000-8000-000000000001",
          body: "Check fare",
          trip: { ...trip, [field]: value },
        }),
      }),
    );
    assert.equal(response.status, 400, field);
  }
  assert.deepEqual(calls, []);
});

test("generated client round-trips a microsecond saved-filter cursor through the HTTP boundary", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  const cursor = {
    id: savedFilter.id,
    pinned: true,
    updatedAt: "2026-11-13T10:00:00.000123Z",
  };
  assert.deepEqual(
    await Effect.runPromise(client.savedFilters.list({ query: { cursor } })),
    {
      rows: [],
      nextCursor: null,
    },
  );
  assert.deepEqual(calls, [["savedFilters", { cursor }]]);
});

test("saved-filter query round-trips bounded global search and recent IDs through the HTTP boundary", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  const cursor = {
    id: savedFilter.id,
    pinned: false,
    updatedAt: "2026-11-13T10:00:00.000123Z",
  };
  const ids = Array.from(
    { length: 5 },
    (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  );
  const queries = [
    { q: "" },
    { q: " \t\n " },
    { q: "Airport % _ ' \\ 10001" },
    { q: "x".repeat(200), ids, cursor },
    { ids: [] },
  ];
  for (const query of queries) {
    assert.deepEqual(
      await Effect.runPromise(client.savedFilters.list({ query })),
      {
        rows: [],
        nextCursor: null,
      },
    );
  }
  assert.deepEqual(
    calls,
    queries.map((query) => ["savedFilters", query]),
  );
});

test("generated saved-filter client rejects search or IDs outside their bounds before sending", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  for (const query of [
    { q: "x".repeat(201) },
    { ids: Array(6).fill(savedFilter.id) },
    { ids: ["bad-id"] },
  ]) {
    const result = await Effect.runPromise(
      Effect.result(client.savedFilters.list({ query })),
    );
    assert.ok(
      result._tag === "Failure" && Schema.isSchemaError(result.failure),
    );
  }
  assert.deepEqual(calls, []);
});

test("comments preserve snapshots and the database author despite forged headers", async (t) => {
  const { app, client, calls } = fixture(undefined, {
    email: "avery@example.test",
    name: "Avery Morgan",
  });
  t.after(app.dispose);
  const trip = {
    trip_id: "7b2c6ab2-6f7d-4f8a-a05f-d07e4eb84a19",
    pickup_at: "2016-01-20 09:42:00",
    dropoff_at: "2016-01-20 09:56:00",
    pickup_zip: "10001",
    dropoff_zip: "10019",
    distance: 3.2,
    fare: 18.5,
    duration: 14,
  };
  const cursor = {
    id: savedFilter.id,
    createdAt: "2026-11-14T10:00:00.123456Z",
  };
  assert.deepEqual(
    await Effect.runPromise(
      client.tripComments.list({ query: { tripId: trip.trip_id, cursor } }),
    ),
    { rows: [], nextCursor: null },
  );
  assert.deepEqual(calls.at(-1), [
    "tripComments",
    { tripId: trip.trip_id, cursor },
  ]);
  const legacy = new URLSearchParams({
    trip: JSON.stringify(trip),
    cursor: JSON.stringify(cursor),
  });
  const oldClient = await app.handler(
    new Request(`http://localhost/api/trip-comments?${legacy.toString()}`),
  );
  assert.equal(oldClient.status, 400);
  assert.equal(calls.filter(([name]) => name === "tripComments").length, 1);
  const input = { id: savedFilter.id, trip, body: "Check the fare" };
  const response = await app.handler(
    new Request("http://localhost/api/trip-comments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Preferred-Username": "Spoofed viewer",
        "X-Forwarded-Email": "spoof@example.test",
      },
      body: JSON.stringify({
        ...input,
        author: { name: "Spoofed author", email: null },
      }),
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const author = { name: "Avery Morgan", email: "avery@example.test" };
  assert.deepEqual(await response.json(), {
    ...input,
    author,
    created_at: "2026-11-14T10:00:00Z",
  });
  assert.deepEqual(calls.at(-1), ["addTripComment", { input }]);
  const count = calls.length;
  for (const body of ["", " \t\n", "x".repeat(4001)]) {
    const invalid = await app.handler(
      new Request("http://localhost/api/trip-comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, body }),
      }),
    );
    assert.equal(invalid.status, 400);
  }
  assert.equal(calls.length, count);
});
