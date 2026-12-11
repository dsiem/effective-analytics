import assert from "node:assert/strict";
import { test } from "node:test";

import { Effect, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Story } from "effect/ui/testing";
import * as Trips from "../src/features/trips/model";
import { TripsPage } from "../src/features/trips/page";
import { loadCommentCounts } from "../src/features/trips/commands";
import { Message as TripMessage } from "../src/features/trips/messages";
import { trip, tripSummaryFor } from "./trip-fixture";

test("the trip route starts the right load immediately and preview edits keep its rows", () => {
  const query = { filters: { zip: "10001" }, sort: "fare" } as const;
  const preview = JSON.stringify({
    match: "all",
    filters: [{ field: "fare", op: "gte", values: ["20"] }],
    sorts: [],
  });
  const page = Story.start(TripsPage, { query, preview });
  assert.deepEqual(page.model.list.preview, {
    _tag: "Loading",
    query,
    rows: [],
  });
  const generation = page.model.list.loadGeneration;
  const batch = TripMessage.RecordBatch({
    generation,
    rows: [tripSummaryFor(trip)],
  });
  page.send(batch);
  assert.deepEqual(Trips.visibleRows(page.model), []);

  page.props({
    query: { ...query, filters: { ...query.filters } },
    preview: "",
  });
  assert.deepEqual(Trips.visibleRows(page.model), batch.rows);
  assert.equal(page.model.list.loadGeneration, generation);

  const next = { ...query, filters: { zip: "10002" } };
  page.props({ query: next, preview: "" }).send(batch);
  assert.deepEqual(page.model.list.preview, {
    _tag: "Loading",
    query: next,
    rows: [],
  });
  assert.equal(page.model.list.loadGeneration, generation + 1);
});

test("comment counts from an older trip window cannot replace the current rows' counts", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(TripsPage, {
      query: { filters: {}, sort: "newest" },
      preview: "",
    });
    const generation = story.model.list.loadGeneration;
    story
      .send(
        TripMessage.RecordBatch({ generation, rows: [tripSummaryFor(trip)] }),
      )
      .send(
        TripMessage.TripsScrolled({
          generation,
          visible: { first: 0, last: 0 },
        }),
      );
    const old = loadCommentCounts(
      [trip.trip_id],
      story.model.commentCounts.version,
    );
    story.expectExact(old).keepPending(old).send(TripMessage.ReloadRecords());
    const nextGeneration = story.model.list.loadGeneration;
    story
      .send(
        TripMessage.RecordBatch({
          generation: nextGeneration,
          rows: [tripSummaryFor(trip)],
        }),
      )
      .send(
        TripMessage.TripsScrolled({
          generation: nextGeneration,
          visible: { first: 0, last: 0 },
        }),
      );
    const current = loadCommentCounts(
      [trip.trip_id],
      story.model.commentCounts.version,
    );
    story
      .expectExact(old, current)
      .resolve(current, { [trip.trip_id]: 3 })
      .resolve(old, { [trip.trip_id]: 0 });
    assert.equal(
      Option.getOrThrow(AsyncResult.value(story.model.commentCounts.data))[
        trip.trip_id
      ],
      3,
    );
  }).pipe(Effect.scoped, Effect.runPromise));

test("comment-count denial needs an explicit retry and uses the current window", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(TripsPage, {
      query: { filters: {}, sort: "newest" },
      preview: "",
    });
    const generation = story.model.list.loadGeneration;
    const rows = Array.from({ length: 100 }, (_, index) => ({
      ...tripSummaryFor(trip),
      trip_id: `trip-${index}`,
    }));
    story.send(TripMessage.RecordBatch({ generation, rows })).send(
      TripMessage.TripsScrolled({
        generation,
        visible: { first: 0, last: 9 },
      }),
    );
    const old = loadCommentCounts(
      rows.slice(0, 10).map((row) => row.trip_id),
      story.model.commentCounts.version,
    );
    story
      .expectExact(old)
      .keepPending(old)
      .send(
        TripMessage.TripsScrolled({
          generation,
          visible: { first: 60, last: 69 },
        }),
      )
      .fail(old, {
        error: { code: "permission_denied", message: "Permission is required" },
      });
    story.expectNone().send(TripMessage.RetryCommentCounts());
    const retry = loadCommentCounts(
      rows.slice(60, 70).map((row) => row.trip_id),
      story.model.commentCounts.version,
    );
    story
      .expectExact(retry)
      .resolve(
        retry,
        Object.fromEntries(rows.slice(60, 70).map((row) => [row.trip_id, 0])),
      );
    story.props({
      query: { filters: { zip: trip.pickup_zip }, sort: "newest" },
      preview: "",
    });
    const nextGeneration = story.model.list.loadGeneration;
    story
      .send(
        TripMessage.RecordBatch({
          generation: nextGeneration,
          rows: [tripSummaryFor(trip)],
        }),
      )
      .send(
        TripMessage.TripsScrolled({
          generation: nextGeneration,
          visible: { first: 0, last: 0 },
        }),
      );
    const next = loadCommentCounts(
      [trip.trip_id],
      story.model.commentCounts.version,
    );
    story.expectExact(next).resolve(next, { [trip.trip_id]: 0 });
  }).pipe(Effect.scoped, Effect.runPromise));

test("comment requests follow the filtered and sorted viewport", () =>
  Effect.gen(function* () {
    const preview = JSON.stringify({
      match: "all",
      filters: [{ field: "fare", op: "gte", values: ["20"] }],
      sorts: [{ field: "distance", direction: "desc" }],
    });
    const story = yield* Story.make(TripsPage, {
      query: { filters: {}, sort: "newest" },
      preview,
    });
    const generation = story.model.list.loadGeneration;
    story.send(
      TripMessage.RecordBatch({
        generation,
        rows: [
          tripSummaryFor(trip),
          { ...tripSummaryFor(trip), trip_id: "near", fare: 30, distance: 1 },
          { ...tripSummaryFor(trip), trip_id: "far", fare: 30, distance: 8 },
        ],
      }),
    );
    story.send(
      TripMessage.TripsScrolled({ generation, visible: { first: 0, last: 0 } }),
    );
    const load = loadCommentCounts(["far"], story.model.commentCounts.version);
    story.expectExact(load).resolve(load, { far: 0 });
  }).pipe(Effect.scoped, Effect.runPromise));
