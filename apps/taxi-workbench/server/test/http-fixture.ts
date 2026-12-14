import { Collaboration, type Stores } from "../src/collaboration.js";
import { ConfigProvider, Effect, Layer, Redacted, Stream } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import type {
  SavedFilter,
  SavedFilterInput,
} from "@effective-analytics/taxi-contracts/saved-filters";
import type { TripComments as TripCommentPage } from "@effective-analytics/taxi-contracts/trip-comments";
import { type Trip } from "@effective-analytics/taxi-contracts/trips";
import { AnalysisRuns } from "../src/analysis-runs.js";
import { Analytics } from "../src/taxi/analytics.js";
import { TripNotFound } from "../src/errors.js";
import { Genie } from "../src/genie/service.js";
import { Routes } from "../src/routes.js";
import { Settings } from "../src/settings.js";
import { Workspace } from "../src/workspace.js";

export const operation = {
  conversationId: "conversation-1",
  messageId: "message-1",
};
export const savedFilter: SavedFilterInput = {
  visibility: "shared",
  id: "472a6613-2337-4af1-a416-e9b6b61064dd",
  title: "Finding",
  body: "Fare analysis",
  filters: { from: "2016-01-01", zip: "10001" },
  version: null,
};
export const metadata = { from: "2016-01-01", to: "2016-12-31", trips: 10 };
export const filters = { from: "2016-01-01", to: "2016-02-01", zip: "10001" };
export const sort = "fare";
export const tripSummary = {
  trip_id: "trip-1",
  pickup_at: "2016-01-20 10:00:00.123456",
  dropoff_at: "2016-01-20 10:10:00.987654",
  pickup_zip: "10001",
  dropoff_zip: "Unknown",
  fare: 10,
  distance: 2,
  duration: 10,
};
export const trip: Trip = {
  ...tripSummary,
  details: {
    source_file: "test.csv",
    vendor_id: null,
    passenger_count: null,
    rate_code_id: null,
    store_and_fwd_flag: null,
    payment_type: null,
    pickup_location: null,
    dropoff_location: null,
    tip_amount: 0,
    tolls_amount: null,
    extra: null,
    mta_tax: null,
    improvement_surcharge: null,
    total_amount: null,
  },
};
export const overview = {
  summary: {
    trips: 10,
    revenue: 100,
    avg_fare: 10,
    avg_distance: 2,
    avg_duration: 5,
  },
  daily: [],
  hourly: [],
  zones: [],
  queriedAt: "2026-11-13T00:00:00Z",
};

export const pageCursor = "00000000-0000-4000-8000-000000000000.1";
export const firstTripPage = {
  rows: [tripSummary],
  nextCursor: pageCursor,
  hasMoreMatches: true,
};
export const nextTripPage = {
  rows: [{ ...tripSummary, trip_id: "trip-2" }],
  nextCursor: null,
  hasMoreMatches: true,
};
export const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));

export const fixture = (
  history: TripCommentPage = {
    rows: [],
    nextCursor: null,
  },
  author?: { name: string; email: string },
) => {
  const calls: Array<readonly [string, unknown]> = [];
  let savedFilters: SavedFilter[] = [];
  const record = <A>(name: string, input: unknown, output: A) =>
    Effect.sync(() => {
      calls.push([name, input]);
      return output;
    });
  const unexpectedRun = Effect.die("Unexpected analysis operation");
  const app = HttpRouter.toWebHandler(
    Routes.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Workspace, {
            principal: "app",
            host: "https://workspace.invalid",
            requestEvents: () =>
              Effect.die("Unexpected workspace event request"),
            accessToken: Effect.succeed(Redacted.make("unused")),
            request: () => Effect.die("Unexpected workspace request"),
          }),
          Layer.succeed(AnalysisRuns, {
            list: unexpectedRun,
            get: () => unexpectedRun,
            submit: () => unexpectedRun,
            result: () => unexpectedRun,
          }),
          Layer.succeed(Analytics, {
            metadata: Effect.succeed(metadata),
            overview: (input) => record("overview", input, overview),
            patterns: (input) => record("patterns", input, []),
            hotspots: (input) =>
              record("gps", input, {
                endpoint: input.endpoint ?? "pickup",
                matchingTrips: 10,
                locatedTrips: 0,
                shownTrips: 0,
                totalCells: 0,
                truncated: false,
                cells: [],
                queriedAt: "2016-02-01T00:00:00Z",
              }),
            trips: (input) => record("trips", input, bytes(firstTripPage)),
            tripPage: (cursor) =>
              record("tripPage", cursor, bytes(nextTripPage)),
            tripDetails: (tripId) =>
              tripId === trip.trip_id
                ? record("tripDetails", tripId, trip)
                : Effect.fail(new TripNotFound({ message: "Trip not found" })),
          }),
          Layer.succeed(Genie, {
            forViewer: () =>
              Effect.succeed({
                downloadCsv: (reference) =>
                  record(
                    "downloadCsv",
                    reference,
                    Stream.make(new TextEncoder().encode("count\r\n10\r\n")),
                  ),
                submit: (input) => record("submit", input, operation),
                poll: (input) =>
                  record("poll", input, {
                    ...operation,
                    state: "completed" as const,
                    status: "COMPLETED",
                  }),
                cancel: ({ conversationId, responseId }) =>
                  record(
                    "cancelGenieAgent",
                    { conversationId, responseId },
                    {
                      conversationId,
                      messageId: responseId,
                      mode: "agent" as const,
                      state: "cancelled" as const,
                      status: "CANCELLED",
                    },
                  ),
                result: (input) =>
                  record("result", input, {
                    ...operation,
                    text: "Ten trips",
                    queries: [],
                  }),
              }),
          }),
          Layer.succeed(
            Collaboration,
            Effect.succeed<Stores>({
              comments: {
                counts: (tripIds) =>
                  record("tripCommentCounts", { tripIds }, {}),
                list: ({ recordId: tripId, ...search }) =>
                  record(
                    "tripComments",
                    { tripId, ...search },
                    {
                      ...history,
                      rows: history.rows.map(({ trip: record, ...rest }) => ({
                        ...rest,
                        record,
                      })),
                    },
                  ),
                add: ({ record: trip, ...draft }) =>
                  record(
                    "addTripComment",
                    { input: { ...draft, trip } },
                    {
                      ...draft,
                      record: trip,
                      author: author ?? null,
                      created_at: "2026-11-14T10:00:00Z",
                    },
                  ),
              },
              filters: {
                list: (search) =>
                  Effect.sync(() => {
                    if (
                      search.cursor ||
                      search.q !== undefined ||
                      search.ids !== undefined
                    )
                      calls.push(["savedFilters", search]);
                    return { rows: savedFilters, nextCursor: null };
                  }),
                save: (input) =>
                  Effect.sync(() => {
                    calls.push(["save", input]);
                    const saved = {
                      ...input,
                      version: (input.version ?? 0) + 1,
                      pinned: false,
                      author: null,
                      is_owner: false,
                      created_at: "2026-11-13",
                      updated_at: "2026-11-13",
                    };
                    savedFilters = [saved];
                    return saved;
                  }),
                pin: (id, input) =>
                  record(
                    "pin",
                    { id, ...input },
                    {
                      ...savedFilter,
                      version: input.version + 1,
                      pinned: input.pinned,
                      author: null,
                      is_owner: false,
                      created_at: "2026-11-13",
                      updated_at: "2026-11-13",
                    },
                  ),
                remove: (id) =>
                  Effect.sync(() => {
                    calls.push(["remove", id]);
                    savedFilters = savedFilters.filter(
                      (entry) => entry.id !== id,
                    );
                    return undefined;
                  }),
              },
            }),
          ),
          Settings.layer.pipe(
            Layer.provide(
              Layer.succeed(
                ConfigProvider.ConfigProvider,
                ConfigProvider.fromEnvRecord({}),
              ),
            ),
          ),
        ),
      ),
      Layer.provideMerge(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
  const fetch: typeof globalThis.fetch = (input, init) =>
    app.handler(new Request(input, init));
  const client = Effect.runSync(
    HttpApiClient.make(AppApi, { baseUrl: "http://localhost" }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
  return { app, client, calls };
};
