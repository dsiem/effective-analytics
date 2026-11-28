import assert from "node:assert/strict";
import { test } from "node:test";
import { Dialog } from "@foldkit/ui";
import { Effect, Option, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AsyncData } from "foldkit";
import { given, message, model, story } from "foldkit/story";
import { AppApi } from "@dsiem/analytics-shared/api";
import { TripCommentInput } from "@dsiem/analytics-shared/trip-comments";
import * as Features from "../src/app/features";
import { update } from "../src/app/update";
import { Message as TripMessage } from "../src/features/trips/messages";
import * as Trips from "../src/features/trips/model";
import { subscriptions } from "../src/features/trips/records";
import { reloadTrips, updateTrips } from "../src/features/trips/update";
import { ApiClient } from "../src/lib/api-client";
import { fail, succeed } from "../src/lib/command-result";
import { open, runRequest } from "./app-fixture";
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
  const { records } = subscriptions;
  const start = reloadTrips(Trips.init(), {
    filters: {},
    sort: "newest",
  }).model;
  const deps = records.modelToDependencies(start);
  const messages = await Effect.runPromise(
    records.dependenciesToStream(deps).pipe(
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

test("reopening the same trip keeps fresh comments when the original list arrives late", async () => {
  const inspect = Features.trips.toParentMessage(
    TripMessage.InspectComments({ trip }),
  );
  const opened = update(open("/trips").model, inspect);
  const closed = update(
    opened.model,
    Features.trips.toParentMessage(TripMessage.Close()),
  );
  const reopened = update(closed.model, inspect);
  const note = {
    id: "00000000-0000-4000-8000-000000000001",
    trip,
    body: "Current note",
    author: null,
    created_at: "2026-11-17T09:00:00Z",
  };
  const reply = (
    model: ReturnType<typeof open>["model"],
    rows: [typeof note] | [],
  ) =>
    Features.trips.toParentMessage(
      TripMessage.LoadedComments({
        rowId: trip.trip_id,
        generation: model.tripsState.commentLoadGeneration,
        result: succeed({ rows, nextCursor: null }),
      }),
    );
  const fresh = reply(reopened.model, [note]);
  const stale = reply(opened.model, []);
  story(
    update,
    given(reopened.model),
    message(fresh),
    message(stale),
    model(({ tripsState }) => {
      assert.deepEqual(
        Option.getOrUndefined(
          tripsState.inspector.pipe(
            Option.flatMap((inspector) => inspector.comments.data),
          ),
        )?.rows.map(({ body }) => body),
        ["Current note"],
      );
    }),
  );
});

test("lost comment responses replay the attempted payload until the draft is edited", async () => {
  let next = open("/trips");
  const send = (action: TripMessage) => {
    next = update(next.model, Features.trips.toParentMessage(action));
  };
  async function post() {
    send(TripMessage.Post());
    const reply = await runRequest(
      next,
      "PostComment",
      async (url, options) => {
        const payload = Schema.decodeUnknownSync(TripCommentInput)(
          await new Request(url, options).json(),
        );
        submissions.push(payload);
        throw new TypeError("Response lost");
      },
    );
    next = update(next.model, reply);
  }
  const detailReply = (record: typeof trip) =>
    TripMessage.LoadedDetail({
      rowId: record.trip_id,
      generation: next.model.tripsState.detailLoadGeneration,
      result: succeed(record),
    });
  const submissions: TripCommentInput[] = [];
  send(TripMessage.InspectTrip({ trip }));
  send(detailReply(trip));
  send(TripMessage.Edit({ body: "First finding" }));
  await post();
  send(TripMessage.Close());
  send(TripMessage.InspectTrip({ trip: { ...trip, fare: 14 } }));
  const refreshedDetails = detailReply({ ...trip, fare: 14 });
  await post();
  const [first, retry] = submissions;
  assert.ok(first);
  assert.deepEqual(retry, first);
  send(TripMessage.Edit({ body: "Edited finding" }));
  send(refreshedDetails);
  await post();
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
  const posting = updateTrips(drafted.model, TripMessage.Post());
  assert.deepEqual(
    posting.commands?.find(({ name }) => name === "PostComment")?.args,
    {
      row: snapshot,
      body: input.body,
      retryId: null,
      generation: posting.model.postGeneration,
    },
  );

  const edited = updateTrips(posting.model, TripMessage.Edit({ body: newer }));
  const completed = updateTrips(
    edited.model,
    TripMessage.PostedComment({
      input: { row: input.trip, id: input.id, body: input.body },
      generation: posting.model.postGeneration,
      result: succeed({
        ...input,
        author: null,
        created_at: "2026-11-14T10:00:00Z",
      }),
    }),
  );
  assert.equal(completed.model.commentDrafts[trip.trip_id]?.body, newer);
  const next = updateTrips(completed.model, TripMessage.Post());
  assert.deepEqual(
    next.commands?.find(({ name }) => name === "PostComment")?.args,
    {
      row: snapshot,
      body: newer,
      retryId: null,
      generation: next.model.postGeneration,
    },
  );
});

test("trip details ignore an earlier selection and retry independently", () => {
  const send = (model: ReturnType<typeof open>["model"], action: TripMessage) =>
    update(model, Features.trips.toParentMessage(action)).model;
  const first = send(open("/trips").model, TripMessage.InspectTrip({ trip }));
  const other = { ...trip, trip_id: "trip-2" };
  const opened = send(first, TripMessage.InspectTrip({ trip: other }));
  const reply = (model: typeof first, record: typeof trip, error = "") =>
    TripMessage.LoadedDetail({
      rowId: record.trip_id,
      generation: model.tripsState.detailLoadGeneration,
      result: error ? fail(error) : succeed(record),
    });
  const failed = send(opened, reply(opened, other, "Details timed out"));
  assert.equal(send(failed, reply(first, trip)), failed);
  const retry = send(failed, TripMessage.RetryDetail());
  assert.equal(
    retry.tripsState.commentLoadGeneration,
    opened.tripsState.commentLoadGeneration,
  );
  assert.deepEqual(
    Option.getOrUndefined(retry.tripsState.inspector)?.details,
    AsyncData.Loading(),
  );
  assert.deepEqual(
    Option.getOrUndefined(send(retry, reply(retry, other)).tripsState.inspector)
      ?.details,
    AsyncData.succeed(other),
  );
});

test("a standalone trip feature closes its inspector and ignores late comments", () => {
  const opened = updateTrips(Trips.init(), TripMessage.InspectTrip({ trip }));
  assert.equal(opened.model.inspectorDialog.isOpen, true);
  const closed = updateTrips(
    opened.model,
    TripMessage.GotInspectorDialogMessage({
      message: Dialog.Message.RequestedClose(),
    }),
  );
  assert.ok(Option.isNone(closed.model.inspector));
  assert.equal(closed.model.inspectorDialog.isOpen, false);
  assert.ok(closed.commands?.some((command) => command.name === "CloseDialog"));
  const late = updateTrips(
    closed.model,
    TripMessage.LoadedComments({
      rowId: trip.trip_id,
      generation: opened.model.commentLoadGeneration,
      result: succeed({ rows: [], nextCursor: null }),
    }),
  );
  assert.ok(Option.isNone(late.model.inspector));
  assert.equal(late.model.inspectorDialog.isOpen, false);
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
        viewport: {
          firstRow: 0,
          visibleEnd: 1,
          tabStart: 0,
          tabEnd: 1,
          rowHeight: 44,
        },
        generation: model.loadGeneration,
      }),
    ).model;
  };
  const start = (model: Trips.Model) =>
    reloadTrips(model, { filters: {}, sort: "newest" }).model;
  const initial = loaded(start(Trips.init()));
  const reset = updateTrips(initial, TripMessage.ResetTrips()).model;
  const refreshed = loaded(start(reset));
  const current = updateTrips(
    refreshed,
    TripMessage.LoadedCommentCounts({
      version: refreshed.commentCounts.version,
      result: succeed({ [trip.trip_id]: 3 }),
    }),
  ).model;
  const late = updateTrips(
    current,
    TripMessage.LoadedCommentCounts({
      version: initial.commentCounts.version,
      result: succeed({ [trip.trip_id]: 0 }),
    }),
  ).model;
  assert.equal(late.commentCounts.data?.[trip.trip_id], 3);
});

test("comment-count denial needs an explicit retry and uses the current window", () => {
  const start = reloadTrips(Trips.init(), { filters: {}, sort: "newest" });
  const rows = Array.from({ length: 100 }, (_, index) => ({
    ...trip,
    trip_id: `trip-${index}`,
  }));
  const top = {
    firstRow: 0,
    visibleEnd: 10,
    tabStart: 0,
    tabEnd: 10,
    rowHeight: 44,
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
      viewport: top,
      generation: loaded.model.loadGeneration,
    }),
  );
  assert.ok(atTop.commands?.some(({ name }) => name === "LoadCommentCounts"));
  const scrolled = updateTrips(
    atTop.model,
    TripMessage.TripsScrolled({
      viewport: {
        firstRow: 60,
        visibleEnd: 70,
        tabStart: 60,
        tabEnd: 70,
        rowHeight: 44,
      },
      generation: loaded.model.loadGeneration,
    }),
  );
  const failed = updateTrips(
    scrolled.model,
    TripMessage.LoadedCommentCounts({
      version: atTop.model.commentCounts.version,
      result: fail({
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
  const ids = current.args?.tripIds;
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
      viewport: top,
    }),
  );
  assert.deepEqual(
    visible.commands?.find(({ name }) => name === "LoadCommentCounts")?.args
      ?.tripIds,
    [trip.trip_id],
    "A new Records search should request counts without manual retry",
  );
});
