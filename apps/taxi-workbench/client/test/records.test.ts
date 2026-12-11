import assert from "node:assert/strict";
import { test } from "node:test";

import { Result, Effect, Option, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";
import { Story } from "effect/ui/testing";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { TripCommentInput } from "@effective-analytics/taxi-contracts/trip-comments";

import { Message as TripMessage } from "../src/features/trips/messages";
import * as Trips from "../src/features/trips/model";
import { TripsPage } from "../src/features/trips/page";
import { records, tripComments } from "../src/features/trips/records";
import {
  applyTripRoute,
  reloadTrips,
  updateTrips,
} from "../src/features/trips/update";
import { ApiClient } from "../src/lib/api-client";

import { commandArgs, apiLayer } from "./app-fixture";
import { trip, tripSummaryFor } from "./trip-fixture";

const { editor } = tripComments;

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

test("Records completes an empty trip page", async () => {
  const httpClient = HttpClient.make((request, url) => {
    assert.equal(url.pathname, "/api/trips");
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({
          rows: [],
          nextCursor: null,
          hasMoreMatches: false,
        }),
      ),
    );
  });

  const start = reloadTrips(Trips.init(), {
    filters: {},
    sort: "newest",
  });
  const [subscription] = records.subscriptions(start.list);
  assert.ok(subscription);
  const messages = await Effect.runPromise(
    subscription.stream.pipe(
      Stream.runCollect,
      Effect.provideServiceEffect(
        ApiClient,
        HttpApiClient.makeWith(AppApi, {
          httpClient,
          baseUrl: "http://fixture.test",
        }),
      ),
    ),
  );
  const loaded = messages.reduce(
    (model, message) => updateTrips(model, message).model,
    start,
  );
  assert.deepEqual(loaded.list.preview, {
    _tag: "Ready",
    rows: [],
    hasMoreMatches: false,
  });
});

test("lost comment responses replay the attempted payload until the draft is edited", async () => {
  let next: ReturnType<typeof editor.update> = { model: editor.init() };
  const send = (action: Parameters<typeof editor.update>[1]) => {
    next = editor.update(next.model, action);
  };
  async function post(row = trip) {
    send(editor.Message.Post({ row }));
    const command = next.commands?.[0];
    assert.ok(command && command._tag === "Effect");
    const reply = await Effect.runPromise(
      command.effect.pipe(
        Effect.provide(editor.layer),
        Effect.provide(
          apiLayer(async (url, options) => {
            const payload = Schema.decodeUnknownSync(TripCommentInput)(
              await new Request(url, options).json(),
            );
            submissions.push(payload);
            throw new TypeError("Response lost");
          }),
        ),
      ),
    );
    assert.equal(reply._tag, "PostedComment");
    next = editor.update(next.model, reply);
  }
  const submissions: TripCommentInput[] = [];
  send(editor.Message.Edit({ rowId: trip.trip_id, body: "First finding" }));
  await post();
  await post({ ...trip, fare: 14 });
  const [first, retry] = submissions;
  assert.ok(first);
  assert.deepEqual(retry, first);
  send(editor.Message.Edit({ rowId: trip.trip_id, body: "Edited finding" }));
  await post({ ...trip, fare: 14 });
  const edited = submissions[2];
  assert.ok(edited);
  assert.notEqual(edited.id, first.id);
  assert.equal(edited.body, "Edited finding");
  assert.equal(edited.trip.fare, 14);
  assert.deepEqual(edited.trip.details, trip.details);
});

test("a post completion keeps a newer draft available as a new submission", () => {
  const snapshot = tripSummaryFor(trip);
  const input: TripCommentInput = {
    id: "00000000-0000-4000-8000-000000000001",
    trip: snapshot,
    body: "First finding",
  };
  const newer = "Next finding, typed while posting";
  const drafted = editor.update(
    editor.init(),
    editor.Message.Edit({ rowId: trip.trip_id, body: input.body }),
  );
  const posting = editor.update(
    drafted.model,
    editor.Message.Post({ row: snapshot }),
  );
  assert.deepEqual(commandArgs(posting.commands?.[0]), {
    row: snapshot,
    body: input.body,
    retryId: null,
  });

  const edited = editor.update(
    posting.model,
    editor.Message.Edit({ rowId: trip.trip_id, body: newer }),
  );
  const completed = editor.update(
    edited.model,
    editor.Message.PostedComment({
      input: { row: input.trip, id: input.id, body: input.body },
      sequence: 1,
      result: Result.succeed({
        ...input,
        author: null,
        created_at: "2026-11-14T10:00:00Z",
      }),
    }),
  );
  assert.equal(completed.model.commentDrafts[trip.trip_id]?.body, newer);
  const next = editor.update(
    completed.model,
    editor.Message.Post({ row: snapshot }),
  );
  assert.deepEqual(commandArgs(next.commands?.[0]), {
    row: snapshot,
    body: newer,
    retryId: null,
  });
});

test("comment counts from an older trip window cannot replace the current rows' counts", () => {
  const loaded = (model: Trips.Model) => {
    const response = updateTrips(
      model,
      TripMessage.RecordBatch({
        generation: model.list.loadGeneration,
        rows: [tripSummaryFor(trip)],
      }),
    );
    return updateTrips(
      response.model,
      TripMessage.TripsScrolled({
        visible: {
          first: 0,
          last: 0,
        },
        generation: model.list.loadGeneration,
      }),
    ).model;
  };
  const start = (model: Trips.Model) =>
    reloadTrips(model, { filters: {}, sort: "newest" });
  const initial = loaded(start(Trips.init()));
  const refreshed = loaded(start(initial));
  const current = updateTrips(
    refreshed,
    TripMessage.LoadedCommentCounts({
      version: refreshed.commentCounts.version,
      result: Result.succeed({ [trip.trip_id]: 3 }),
    }),
  ).model;
  const late = updateTrips(
    current,
    TripMessage.LoadedCommentCounts({
      version: initial.commentCounts.version,
      result: Result.succeed({ [trip.trip_id]: 0 }),
    }),
  ).model;
  assert.equal(
    Option.getOrThrow(AsyncResult.value(late.commentCounts.data))[trip.trip_id],
    3,
  );
});

test("comment-count denial needs an explicit retry and uses the current window", () => {
  const start = reloadTrips(Trips.init(), { filters: {}, sort: "newest" });
  const rows = Array.from({ length: 100 }, (_, index) => ({
    ...trip,
    trip_id: `trip-${index}`,
  }));
  const top = {
    first: 0,
    last: 9,
  };
  const loaded = updateTrips(
    start,
    TripMessage.RecordBatch({
      generation: start.list.loadGeneration,
      rows: rows.map(tripSummaryFor),
    }),
  );
  const atTop = updateTrips(
    loaded.model,
    TripMessage.TripsScrolled({
      visible: top,
      generation: loaded.model.list.loadGeneration,
    }),
  );
  assert.ok(atTop.commands?.some(({ name }) => name === "LoadCommentCounts"));
  const scrolled = updateTrips(
    atTop.model,
    TripMessage.TripsScrolled({
      visible: {
        first: 60,
        last: 69,
      },
      generation: loaded.model.list.loadGeneration,
    }),
  );
  const failed = updateTrips(
    scrolled.model,
    TripMessage.LoadedCommentCounts({
      version: atTop.model.commentCounts.version,
      result: Result.fail({
        _tag: "AccessDenied",
        message: "Permission is required",
      }),
    }),
  );
  assert.ok(!failed.commands?.some(({ name }) => name === "LoadCommentCounts"));
  const retry = updateTrips(failed.model, TripMessage.RetryCommentCounts());
  const current = retry.commands?.find(
    ({ name }) => name === "LoadCommentCounts",
  );
  assert.ok(current, "The current window received no count request");
  const ids = commandArgs(current).tripIds;
  assert.ok(Array.isArray(ids));
  assert.ok(ids.includes("trip-60"));
  assert.ok(!ids.includes("trip-0"));

  const nextSearch = reloadTrips(failed.model, {
    filters: { zip: trip.pickup_zip },
    sort: "newest",
  });
  const newRows = updateTrips(
    nextSearch,
    TripMessage.RecordBatch({
      generation: nextSearch.list.loadGeneration,
      rows: [tripSummaryFor(trip)],
    }),
  );
  const visible = updateTrips(
    newRows.model,
    TripMessage.TripsScrolled({
      generation: nextSearch.list.loadGeneration,
      visible: top,
    }),
  );
  assert.deepEqual(
    commandArgs(
      visible.commands?.find(({ name }) => name === "LoadCommentCounts"),
    ).tripIds,
    [trip.trip_id],
    "A new Records search should request counts without manual retry",
  );
});

test("comment requests follow the filtered and sorted viewport", () => {
  const start = reloadTrips(Trips.init(), { filters: {}, sort: "newest" });
  const generation = start.list.loadGeneration;
  const loaded = updateTrips(
    start,
    TripMessage.RecordBatch({
      generation,
      rows: [
        tripSummaryFor(trip),
        { ...tripSummaryFor(trip), trip_id: "near", fare: 30, distance: 1 },
        { ...tripSummaryFor(trip), trip_id: "far", fare: 30, distance: 8 },
      ],
    }),
  ).model;
  const filtered = applyTripRoute(
    loaded,
    loaded.query,
    JSON.stringify({
      match: "all",
      filters: [{ field: "fare", op: "gte", values: ["20"] }],
      sorts: [{ field: "distance", direction: "desc" }],
    }),
  );
  const visible = updateTrips(
    filtered,
    TripMessage.TripsScrolled({ generation, visible: { first: 0, last: 0 } }),
  );
  assert.deepEqual(
    commandArgs(
      visible.commands?.find(({ name }) => name === "LoadCommentCounts"),
    ).tripIds,
    ["far"],
  );
});
