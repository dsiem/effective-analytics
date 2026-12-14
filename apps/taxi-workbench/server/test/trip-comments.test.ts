import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { TripCommentInput } from "@effective-analytics/taxi-contracts/trip-comments";
import type { TripSnapshot } from "@effective-analytics/taxi-contracts/trips";
import { initializeAppSchema } from "../../scripts/lakebase-schema.js";
import { withLakebase, viewer, asBob } from "./lakebase-fixture.js";

const trip: TripSnapshot = {
  trip_id: "7b2c6ab2-6f7d-4f8a-a05f-d07e4eb84a19",
  pickup_at: "2016-01-20 09:42:00",
  dropoff_at: "2016-01-20 09:56:00",
  pickup_zip: "10001",
  dropoff_zip: "10019",
  distance: 3.2,
  fare: 18.5,
  duration: 14,
};
const author = { name: "Alice Jones", email: "aj@example.org" };

test("comment boundaries reject empty, oversized and invalid record payloads", () => {
  const input = { id: randomUUID(), trip, body: "Check the fare" };
  assert.deepEqual(Schema.decodeUnknownSync(TripCommentInput)(input), input);
  for (const body of ["", " \n\t ", "x".repeat(4001)])
    assert.throws(() =>
      Schema.decodeUnknownSync(TripCommentInput)({ ...input, body }),
    );
  assert.throws(() =>
    Schema.decodeUnknownSync(TripCommentInput)({
      ...input,
      trip: { ...trip, fare: "18.50" },
    }),
  );
  assert.throws(() =>
    Schema.decodeUnknownSync(TripCommentInput)({
      ...input,
      trip: { ...trip, pickup_at: "x".repeat(81) },
    }),
  );
});

test("comments persist per trip ID, preserve snapshots and authors, and safely replay a lost response", async () => {
  await withLakebase(({ comments, sql }) =>
    Effect.gen(function* () {
      const input = {
        id: randomUUID(),
        record: trip,
        body: "Check this fare against similar trips.",
      };
      assert.deepEqual(yield* comments.list({ recordId: trip.trip_id }), {
        rows: [],
        nextCursor: null,
      });
      const otherTripId = randomUUID();
      assert.deepEqual(yield* comments.counts([trip.trip_id, otherTripId]), {
        [trip.trip_id]: 0,
        [otherTripId]: 0,
      });
      const saved = yield* comments.add(input);
      yield* initializeAppSchema(sql);
      assert.deepEqual(yield* comments.add(input), saved);
      assert.deepEqual(
        (yield* comments.list({ recordId: trip.trip_id })).rows,
        [saved],
      );
      assert.equal(saved.body, input.body);
      assert.deepEqual(saved.author, author);
      assert.deepEqual(saved.record, trip);
      for (const op of [
        comments.add({ ...input, body: "Different" }),
        comments.add({ ...input, record: { ...trip, trip_id: randomUUID() } }),
        asBob(comments.add(input)),
      ])
        assert.equal((yield* Effect.flip(op))._tag, "InvalidRequest");
      assert.deepEqual(
        yield* comments.add({ ...input, record: { ...trip, fare: 25 } }),
        saved,
      );
      assert.deepEqual(yield* comments.list({ recordId: randomUUID() }), {
        rows: [],
        nextCursor: null,
      });
      assert.equal(
        (yield* comments
          .add({ ...input, id: randomUUID() })
          .pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              viewer(""),
            ),
            Effect.flip,
          ))._tag,
        "PermissionDenied",
      );
      yield* asBob(comments.add({ ...input, id: randomUUID() }));
      assert.equal(
        (yield* comments.list({ recordId: trip.trip_id })).rows.length,
        2,
      );
      assert.deepEqual(yield* comments.counts([trip.trip_id, otherTripId]), {
        [trip.trip_id]: 2,
        [otherTripId]: 0,
      });
      assert.equal(
        (yield* comments.list({ recordId: trip.trip_id })).rows.find(
          (row) => row.id === saved.id,
        )?.body,
        input.body,
      );
    }),
  );
});

test("rejects non-finite trip measures without persisting the comment", async () => {
  await withLakebase(({ comments }) =>
    Effect.gen(function* () {
      const invalid = yield* Effect.result(
        comments.add({
          id: randomUUID(),
          record: { ...trip, fare: Infinity },
          body: "Invalid",
        }),
      );
      assert.ok(
        invalid._tag === "Failure" && invalid.failure._tag === "InvalidRequest",
      );
      assert.deepEqual(
        (yield* comments.list({ recordId: trip.trip_id })).rows,
        [],
      );
      assert.deepEqual(yield* comments.counts([trip.trip_id]), {
        [trip.trip_id]: 0,
      });
    }),
  );
});

test("a stored comment with a missing measure fails its page without changing other threads", async () => {
  await withLakebase(({ comments, sql }) =>
    Effect.gen(function* () {
      const input = { id: randomUUID(), record: trip, body: "Check fare" };
      yield* comments.add(input);
      const other = yield* comments.add({
        ...input,
        id: randomUUID(),
        record: { ...trip, trip_id: randomUUID() },
      });
      yield* sql`UPDATE ea_collaboration.record_comments SET snapshot = ${JSON.stringify({ ...trip, fare: null })}::jsonb WHERE id = ${input.id}::uuid`;
      const failure = yield* Effect.flip(
        comments.list({ recordId: trip.trip_id }),
      );
      assert.equal(failure._tag, "ServiceUnavailable");
      const page = yield* comments.list({ recordId: other.record.trip_id });
      assert.deepEqual(page.rows, [other]);
    }),
  );
});

test("older comments remain reachable with microsecond timestamp ties", async () => {
  await withLakebase(({ comments, sql }) =>
    Effect.gen(function* () {
      for (let index = 0; index < 53; index++)
        yield* comments.add({
          id: randomUUID(),
          record: trip,
          body: String(index),
        });
      yield* sql`UPDATE ea_collaboration.record_comments SET created_at='2026-11-14T10:00:00Z'::timestamptz + (body::int % 3) * INTERVAL '1 microsecond'`;
      assert.deepEqual(yield* comments.counts([trip.trip_id]), {
        [trip.trip_id]: 53,
      });
      const expected = yield* sql<{
        id: string;
      }>`SELECT id::text AS id FROM ea_collaboration.record_comments ORDER BY created_at DESC, id DESC`;
      const ids: string[] = [];
      let search: Parameters<typeof comments.list>[0] = {
        recordId: trip.trip_id,
      };
      for (let page = 0; ; page++) {
        assert.ok(page < 3, "cursor must advance");
        const result = yield* comments.list(search);
        ids.push(...result.rows.map((row) => row.id));
        if (!result.nextCursor) break;
        search = { recordId: trip.trip_id, cursor: result.nextCursor };
      }
      assert.deepEqual(
        ids,
        expected.map((row) => row.id),
      );
      assert.equal(new Set(ids).size, 53);
    }),
  );
});
