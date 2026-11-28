import assert from "node:assert/strict";
import { test } from "node:test";
import { Option } from "effect";
import { AsyncData } from "foldkit";
import { given, message, model, story } from "foldkit/story";
import * as Features from "../src/app/features";
import { Message as AppMessage } from "../src/app/message";
import { Message as NavigationMessage } from "../src/app/navigation";
import { update } from "../src/app/update";
import { overviewViewMessage } from "../src/app/view-messages";
import { Message as FilterMessage } from "../src/features/filters/messages";
import { Message as GenieMessage } from "../src/features/genie/messages";
import { Message as OverviewMessage } from "../src/features/overview/messages";
import { Message as OverviewViewMessage } from "../src/features/overview/view-messages";
import { Message as SavedMessage } from "../src/features/saved-views/messages";
import { Message as TripMessage } from "../src/features/trips/messages";
import { fail, succeed } from "../src/lib/command-result";
import { open, runRequest } from "./app-fixture";
import { trip, tripSummaryFor } from "./trip-fixture";

const navigatedTo = (
  location: Pick<
    ReturnType<typeof NavigationMessage.Navigated>,
    "path" | "query"
  >,
) => Features.navigation.toParentMessage(NavigationMessage.Navigated(location));

test("view intents are translated by the shell with their analysis scope intact", () => {
  const context = {
    page: "overview" as const,
    title: "Trips by pickup date",
    data: "[]",
  };
  const changed = update(
    open("/").model,
    overviewViewMessage(
      OverviewViewMessage.Analyze({ context, question: "Explain these fares" }),
    ),
  );
  assert.equal(changed.model.genieState.genieOpen, true);
  assert.deepEqual(
    changed.model.genieState.genieSelection,
    Option.some(context),
  );
  assert.equal(changed.model.genieState.genieDraft, "Explain these fares");
  const picked = update(
    open("/trip-map").model,
    Features.filters.toParentMessage(FilterMessage.PickZip({ zip: "10019" })),
  );
  assert.ok(
    picked.commands?.some(
      (command) => command.args?.href === "/trip-map?zip=10019",
    ),
  );
  const navigated = update(
    picked.model,
    navigatedTo({ path: "/trip-map", query: "zip=10019" }),
  );
  assert.equal(navigated.model.filtersState.filterDraft.zip, "10019");
});

test("returning to a filter ignores batches and errors from its original stream", () => {
  const opened = open("/trips?zip=10001");
  const visit = (zip: string) =>
    navigatedTo({ path: "/trips", query: `zip=${zip}` });
  const changed = update(opened.model, visit("10002"));
  const returned = update(changed.model, visit("10001"));
  const data = { rows: [tripSummaryFor(trip)], hasMore: false };
  const trips = Features.trips.toParentMessage;
  const generation = returned.model.tripsState.loadGeneration;
  const oldGeneration = opened.model.tripsState.loadGeneration;
  story(
    update,
    given(returned.model),
    message(
      trips(
        TripMessage.RecordBatch({
          generation,
          rows: [tripSummaryFor(trip)],
        }),
      ),
    ),
    message(
      trips(
        TripMessage.RecordBatch({
          generation: oldGeneration,
          rows: [tripSummaryFor({ ...trip, trip_id: "old" })],
        }),
      ),
    ),
    message(
      trips(
        TripMessage.RecordsFinished({
          generation: oldGeneration,
          result: { _tag: "Failed", error: "Timed out" },
        }),
      ),
    ),
    message(
      trips(
        TripMessage.RecordsFinished({
          generation,
          result: { _tag: "Complete", hasMore: false },
        }),
      ),
    ),
    model(({ tripsState }) => {
      assert.deepEqual(tripsState.preview, { _tag: "Ready", ...data });
    }),
  );
});

test("returning to an Overview filter keeps the fresh summary when the original load fails", () => {
  const opened = open("/?zip=10001");
  const visit = (zip: string) =>
    navigatedTo({ path: "/", query: `zip=${zip}` });
  const changed = update(opened.model, visit("10002"));
  const returned = update(changed.model, visit("10001"));
  const data = {
    summary: {
      trips: 17,
      revenue: 100,
      avg_fare: 6,
      avg_distance: 2,
      avg_duration: 10,
    },
    daily: [],
    hourly: [],
    zones: [],
    queriedAt: "2026-11-17T09:00:00Z",
  };
  const loaded = (
    change: ReturnType<typeof open>,
    result: ReturnType<typeof OverviewMessage.LoadedOverview>["result"],
  ) =>
    Features.overview.toParentMessage(
      OverviewMessage.LoadedOverview({
        generation: change.model.overviewState.loadGeneration,
        result,
      }),
    );
  story(
    update,
    given(returned.model),
    message(loaded(returned, succeed(data))),
    message(loaded(opened, fail("Original load timed out"))),
    model(({ overviewState }) => {
      assert.deepEqual(overviewState.overview, AsyncData.succeed(data));
    }),
  );
});

test("a completed focus command keeps the current model reference", () => {
  const initial = open("/").model;
  const result = update(initial, AppMessage.CompletedFocus());
  assert.ok(result.model === initial, "the completion returned a new model");
  assert.deepEqual(result.commands, []);
});

test("navigation retains the trip feature's dialog cleanup commands", () => {
  const opened = update(
    open("/trips").model,
    Features.trips.toParentMessage(TripMessage.InspectTrip({ trip })),
  );
  const navigated = update(opened.model, navigatedTo({ path: "/", query: "" }));
  assert.ok(Option.isNone(navigated.model.tripsState.inspector));
  assert.equal(navigated.model.tripsState.inspectorDialog.isOpen, false);
  assert.ok(
    navigated.commands?.some((command) => command.name === "CloseDialog"),
  );
});

test("sort URLs survive reload and history; saved views restore global scope with default sort", () => {
  const tripLoad = (result: ReturnType<typeof open>) => {
    const { preview } = result.model.tripsState;
    return preview._tag === "Loading" ? preview.query : undefined;
  };
  const opened = open("/trips?zip=10001&sort=fare");
  assert.equal(tripLoad(opened)?.sort, "fare");
  const sorted = update(
    opened.model,
    Features.trips.toParentMessage(TripMessage.SortTrips({ sort: "distance" })),
  );
  assert.equal(tripLoad(sorted)?.sort, "distance");
  assert.ok(
    sorted.commands?.some(
      (command) => command.args?.href === "/trips?zip=10001&sort=distance",
    ),
  );
  const arrived = update(
    sorted.model,
    navigatedTo({ path: "/trips", query: "zip=10001&sort=distance" }),
  );
  assert.equal(
    arrived.model.tripsState.loadGeneration,
    sorted.model.tripsState.loadGeneration,
  );
  const back = update(
    sorted.model,
    navigatedTo({ path: "/trips", query: "zip=10001&sort=fare" }),
  );
  assert.equal(tripLoad(back)?.sort, "fare");
  const applied = update(
    back.model,
    Features.filters.toParentMessage(FilterMessage.ApplyFilters()),
  );
  assert.ok(
    applied.commands?.some(
      (command) => command.args?.href === "/trips?zip=10001&sort=fare",
    ),
  );
  const restoring = update(
    back.model,
    Features.savedViews.toParentMessage(
      SavedMessage.RestoreView({
        savedView: {
          id: "00000000-0000-4000-8000-000000000003",
          title: "January pickups",
          body: "",
          filters: { from: "2016-01-01" },
          version: 1,
          pinned: false,
          created_at: "2026-11-16T10:00:00Z",
          updated_at: "2026-11-16T10:00:00Z",
        },
      }),
    ),
  );
  assert.ok(
    restoring.commands?.some(
      (command) => command.args?.href === "/trips?from=2016-01-01",
    ),
  );
  const restored = update(
    back.model,
    navigatedTo({ path: "/trips", query: "from=2016-01-01" }),
  );
  assert.equal(tripLoad(restored)?.sort, "newest");
  assert.equal(restored.model.filtersState.filterDraft.from, "2016-01-01");
  assert.equal(tripLoad(open("/trips?sort=invalid"))?.sort, "newest");
  const repeated = tripLoad(
    open("/trips?zip=10002&sort=fare&zip=10001&sort=distance"),
  );
  assert.equal(repeated?.sort, "fare");
  assert.deepEqual(repeated?.filters, { zip: "10001" });
});

test("analysis links distinguish valid, malformed, and absent run IDs", () => {
  const linked = open("/analysis?zip=invalid&run=123&run=invalid").model;
  assert.equal(
    Option.getOrUndefined(linked.analysisRunsState.selected)?.id,
    123,
  );
  assert.equal(linked.analysisRunsState.invalidLink, false);
  const malformed = update(
    linked,
    navigatedTo({ path: "/analysis", query: "run=01" }),
  ).model;
  assert.ok(Option.isNone(malformed.analysisRunsState.selected));
  assert.equal(malformed.analysisRunsState.invalidLink, true);
  const absent = update(
    malformed,
    navigatedTo({ path: "/analysis", query: "" }),
  ).model;
  assert.ok(Option.isNone(absent.analysisRunsState.selected));
  assert.equal(absent.analysisRunsState.invalidLink, false);
});

test("Genie submits the filters and pinned chart from Send after navigation", async () => {
  const chart = {
    page: "overview" as const,
    title: "Pinned fare chart",
    data: "[]",
  };
  const pinned = update(
    open("/?zip=10001").model,
    Features.genie.toParentMessage(
      GenieMessage.OpenGenie({ context: chart, question: null }),
    ),
  ).model;
  const sent = update(
    pinned,
    Features.genie.toParentMessage(
      GenieMessage.SendQuestion({ question: "Explain these fares" }),
    ),
  );
  const navigated = update(
    sent.model,
    navigatedTo({ path: "/trips", query: "zip=10002" }),
  ).model;
  const created = await runRequest(sent, "CreateQuestion", async () => {
    assert.fail("Creating a turn should not make a request");
  });
  const submitting = update(navigated, created);
  let payload: unknown;
  await runRequest(submitting, "SubmitQuestion", async (input, options) => {
    const request = new Request(input, options);
    assert.equal(request.method, "POST");
    assert.equal(new URL(request.url).pathname, "/api/genie");
    payload = await request.json();
    return Response.json({
      conversationId: "conversation",
      messageId: "message",
    });
  });
  assert.deepEqual(payload, {
    content: "Explain these fares",
    filters: { zip: "10001" },
    context: chart,
  });
});

test("application opens Genie, dismisses mobile navigation, and requests focus", () => {
  const initial = open("/trips").model;
  const model = {
    ...initial,
    layout: { ...initial.layout, mobileNavigation: true },
  };
  const changed = update(
    model,
    Features.genie.toParentMessage(
      GenieMessage.OpenGenie({ context: null, question: null }),
    ),
  );
  assert.equal(changed.model.genieState.genieOpen, true);
  assert.equal(changed.model.layout.mobileNavigation, false);
  assert.ok(changed.commands?.some((command) => command.name === "Focus"));
});
