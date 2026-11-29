import assert from "node:assert/strict";
import { test } from "node:test";

import { Result, Effect, Option, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AsyncResult } from "effect/reactivity";
import { AppApi } from "@dsiem/taxi-contracts/api";
import { TripCommentInput } from "@dsiem/taxi-contracts/trip-comments";
import { inspection } from "../src/features/trips/records";
import { LoadCommentCounts } from "../src/features/trips/commands";
import { Layer } from "effect";

import { Message as TripMessage } from "../src/features/trips/messages";
import * as Trips from "../src/features/trips/model";
import { records } from "../src/features/trips/records";
import { reloadTrips, updateTrips } from "../src/features/trips/update";
import { ApiClient } from "../src/lib/api-client";

import { commandArgs, apiLayer } from "./app-fixture";
import { trip, tripSummaryFor } from "./trip-fixture";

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
  }).model;
  const [subscription] = records.subscriptions(start);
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
  assert.deepEqual(loaded.preview, { _tag: "Ready", rows: [], hasMore: false });
});

test("lost comment responses replay the attempted payload until the draft is edited", async () => {
  let next: ReturnType<typeof updateTrips> = { model: Trips.init() };
  const send = (action: Parameters<typeof updateTrips>[1]) => {
    next = updateTrips(next.model, action);
  };
  async function post(row = trip) {
    send(TripMessage.Post({ row }));
    const command = next.commands?.find(
      (command) => command.name === "PostComment",
    );
    assert.ok(command && command._tag === "Effect");
    const reply = await Effect.runPromise(
      command.effect.pipe(
        Effect.provide(Layer.merge(inspection.layer, LoadCommentCounts.layer)),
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
    next = updateTrips(next.model, reply);
  }
  const submissions: TripCommentInput[] = [];
  send(TripMessage.InspectTrip({ trip }));
  send(TripMessage.Edit({ body: "First finding" }));
  await post();
  send(TripMessage.Close());
  send(TripMessage.InspectTrip({ trip: { ...trip, fare: 14 } }));
  await post();
  const [first, retry] = submissions;
  assert.ok(first);
  assert.deepEqual(retry, first);
  send(TripMessage.Edit({ body: "Edited finding" }));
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
  const opened = updateTrips(
    Trips.init(),
    TripMessage.InspectTrip({ trip: snapshot }),
  );
  const drafted = updateTrips(
    opened.model,
    TripMessage.Edit({ body: input.body }),
  );
  const posting = updateTrips(
    drafted.model,
    TripMessage.Post({ row: snapshot }),
  );
  assert.deepEqual(
    commandArgs(posting.commands?.find(({ name }) => name === "PostComment")),
    {
      row: snapshot,
      body: input.body,
      retryId: null,
    },
  );

  const edited = updateTrips(posting.model, TripMessage.Edit({ body: newer }));
  const completed = updateTrips(
    edited.model,
    TripMessage.PostedComment({
      input: { row: input.trip, id: input.id, body: input.body },
      result: Result.succeed({
        ...input,
        author: null,
        created_at: "2026-11-14T10:00:00Z",
      }),
    }),
  );
  assert.equal(completed.model.commentDrafts[trip.trip_id]?.body, newer);
  const next = updateTrips(
    completed.model,
    TripMessage.Post({ row: snapshot }),
  );
  assert.deepEqual(
    commandArgs(next.commands?.find(({ name }) => name === "PostComment")),
    {
      row: snapshot,
      body: newer,
      retryId: null,
    },
  );
});

test("comment counts from an older trip window cannot replace the current rows' counts", () => {
  const loaded = (model: Trips.Model) => {
    const response = updateTrips(
      model,
      TripMessage.RecordBatch({
        generation: model.loadGeneration,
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
        generation: model.loadGeneration,
      }),
    ).model;
  };
  const start = (model: Trips.Model) =>
    reloadTrips(model, { filters: {}, sort: "newest" }).model;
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
    start.model,
    TripMessage.RecordBatch({
      generation: start.model.loadGeneration,
      rows: rows.map(tripSummaryFor),
    }),
  );
  const atTop = updateTrips(
    loaded.model,
    TripMessage.TripsScrolled({
      visible: top,
      generation: loaded.model.loadGeneration,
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
      generation: loaded.model.loadGeneration,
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
  }).model;
  const newRows = updateTrips(
    nextSearch,
    TripMessage.RecordBatch({
      generation: nextSearch.loadGeneration,
      rows: [tripSummaryFor(trip)],
    }),
  );
  const visible = updateTrips(
    newRows.model,
    TripMessage.TripsScrolled({
      generation: nextSearch.loadGeneration,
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
