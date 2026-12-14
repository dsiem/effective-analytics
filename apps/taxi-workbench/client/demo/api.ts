import {
  AppApi,
  apiErrorCodes,
  invalidRequestBody,
} from "@effective-analytics/taxi-contracts/api";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { TripCommentCountSearch } from "@effective-analytics/taxi-contracts/trip-comments";
import {
  decodeRefinement,
  defaultTripLimit,
  TripSearch,
  TripSummary,
  refineTrips,
  type TripSort,
} from "@effective-analytics/taxi-contracts/trips";
import { Effect, Layer, Option, Schema, Struct } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { ApiClient } from "../src/lib/api-client";
import {
  matchingTrips,
  metadata,
  overview,
  patterns,
  report,
  run,
  hotspots,
  trips,
} from "./fixtures";

const decodeFilters = Schema.decodeUnknownOption(Filters);
const decodeCommentCounts = Schema.decodeUnknownOption(TripCommentCountSearch);
const emptyPage = { rows: [], nextCursor: null };
const decodeTrips = Schema.decodeUnknownOption(TripSearch);

const sorts = {
  newest: (a, b) => b.pickup_at.localeCompare(a.pickup_at),
  fare: (a, b) => b.fare - a.fare,
  distance: (a, b) => b.distance - a.distance,
} satisfies Record<
  typeof TripSort.Type,
  (a: TripSummary, b: TripSummary) => number
>;

const error = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });
const unavailable = (
  service: "analysis" | "genie" | "lakebase",
  message: string,
) => error(503, `${service}_unavailable`, message);

const fixtureFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname, searchParams } = new URL(request.url);
  if (pathname.startsWith("/api/genie")) {
    return unavailable("genie", "Genie requires a Databricks workspace.");
  }
  if (request.method !== "GET") {
    return pathname === "/api/analysis-runs"
      ? unavailable("analysis", "New analysis runs require Databricks Jobs.")
      : unavailable("lakebase", "The public demo is read-only.");
  }

  const query = Object.fromEntries(searchParams);
  switch (pathname) {
    case "/api/me":
      return Response.json({ name: "Demo visitor", email: "demo@example.com" });
    case "/api/metadata":
      return Response.json(metadata);
    case "/api/patterns":
    case "/api/overview":
    case "/api/trips":
    case "/api/hotspots": {
      const filters = decodeFilters(query);
      if (Option.isNone(filters))
        return Response.json(invalidRequestBody(), { status: 400 });
      const rows = matchingTrips(filters.value);
      if (pathname === "/api/patterns") return Response.json(patterns(rows));
      if (pathname === "/api/overview") return Response.json(overview(rows));
      if (pathname === "/api/hotspots") {
        return Response.json(
          hotspots(rows, query.endpoint === "dropoff" ? "dropoff" : "pickup"),
        );
      }
      const search = decodeTrips(query);
      if (Option.isNone(search))
        return Response.json(invalidRequestBody(), { status: 400 });
      const {
        sort = "newest",
        limit = defaultTripLimit,
        refine,
      } = search.value;
      const ordered = rows.toSorted(
        (a, b) =>
          sorts[sort](a, b) ||
          sorts.newest(a, b) ||
          b.dropoff_at.localeCompare(a.dropoff_at) ||
          a.pickup_zip.localeCompare(b.pickup_zip) ||
          a.dropoff_zip.localeCompare(b.dropoff_zip) ||
          a.fare - b.fare ||
          a.distance - b.distance ||
          a.trip_id.localeCompare(b.trip_id),
      );
      const matching = refine
        ? refineTrips(ordered, decodeRefinement(refine))
        : ordered;
      return Response.json({
        ...emptyPage,
        rows: matching
          .slice(0, limit)
          .map((trip) => Struct.pick(trip, Struct.keys(TripSummary.fields))),
        hasMoreMatches: matching.length > limit,
      });
    }
    case "/api/trip-details": {
      const trip = trips.find(({ trip_id }) => trip_id === query.tripId);
      return trip
        ? Response.json(trip)
        : error(404, apiErrorCodes.TripNotFound, "Sample trip not found.");
    }
    case "/api/saved-filters":
    case "/api/trip-comments":
      return Response.json(emptyPage);
    case "/api/trip-comment-counts": {
      const counts = decodeCommentCounts(query);
      if (Option.isNone(counts))
        return Response.json(invalidRequestBody(), { status: 400 });
      return Response.json(
        Object.fromEntries(counts.value.tripIds.map((id) => [id, 0])),
      );
    }
    case "/api/analysis-runs":
      return Response.json([run]);
    case `/api/analysis-runs/${run.id}`:
      return Response.json(run);
    case `/api/analysis-runs/${run.id}/result`:
      return Response.json(report);
    default:
      return pathname.startsWith("/api/analysis-runs/")
        ? error(
            404,
            apiErrorCodes.JobRunNotFound,
            "Sample analysis run not found.",
          )
        : new Response(null, { status: 404 });
  }
};

export const demoApi = Layer.effect(
  ApiClient,
  Effect.gen(function* () {
    const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
    return yield* HttpApiClient.makeWith(AppApi, {
      httpClient,
      baseUrl: window.location.origin,
    });
  }),
).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fixtureFetch)),
);
