import { Cancelled } from "@effective-analytics/workbench-ui/query-progress";
import type { AsyncResult } from "effect/reactivity";
import {
  commentThread,
  recordDetail,
  recordList,
} from "@effective-analytics/workbench-ui/record-explorer";
import { Effect, Option, Schema, Stream } from "effect";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import {
  TripComment,
  TripCommentCursor,
} from "@effective-analytics/taxi-contracts/trip-comments";
import {
  Trip,
  TripRefinementText,
  TripSnapshot,
  TripSort,
  TripSummary,
} from "@effective-analytics/taxi-contracts/trips";
import { request } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import {
  AccessDenied,
  Notice,
  accessObservation,
} from "../../lib/request-state";

export const TripQuery = Schema.Struct({
  filters: Filters,
  sort: TripSort,
  refine: Schema.optionalKey(TripRefinementText),
});
const name = "Trip";

export const records = recordList({
  name,
  row: TripSummary,
  query: TripQuery,
  error: Schema.Union([Notice, Cancelled]),
  pages: ({ filters, ...table }) =>
    Stream.suspend(() => {
      const visited = new Set<string>();
      return Stream.paginate(
        null,
        Effect.fnUntraced(function* (cursor: string | null) {
          const page = yield* request((client) =>
            cursor === null
              ? client.analytics.trips({ query: { ...filters, ...table } })
              : client.analytics.tripPage({ params: { cursor } }),
          ).pipe(Effect.scoped, Effect.mapError(failure));
          if (page.nextCursor !== null) {
            if (visited.has(page.nextCursor))
              return yield* Effect.fail(
                "The server repeated a trip page. Try again.",
              );
            visited.add(page.nextCursor);
          }
          return [[page], Option.fromNullishOr(page.nextCursor)] as const;
        }),
      );
    }).pipe(
      Stream.interruptWhen(
        Effect.sleep("2 minutes").pipe(
          Effect.andThen(Effect.fail("Trip records timed out. Try again.")),
        ),
      ),
    ),
});

const DetailObservation = Schema.Result(Trip, AccessDenied);
export type TripDetailRead = AsyncResult.AsyncResult<
  typeof DetailObservation.Type,
  Notice
>;

export const tripDetail = recordDetail({
  name,
  row: TripSnapshot,
  detail: DetailObservation,
  error: Notice,
  inspect: ({ trip_id: tripId }) =>
    request((client) =>
      client.analytics.tripDetails({ query: { tripId } }),
    ).pipe(
      Effect.scoped,
      Effect.mapError(failure),
      Effect.flatMap((trip) =>
        trip.trip_id === tripId
          ? Effect.succeed(trip)
          : Effect.fail("Trip details did not match the selected record."),
      ),
      accessObservation,
    ),
});

export const tripComments = commentThread({
  name,
  row: TripSnapshot,
  key: (row) => row.trip_id,
  note: TripComment,
  cursor: TripCommentCursor,
  error: Notice,
  isReadDenied: Schema.is(AccessDenied),
  list: ({ trip_id: tripId }, cursor) =>
    request((client) =>
      client.tripComments.list({
        query: cursor ? { tripId, cursor } : { tripId },
      }),
    ).pipe(Effect.scoped, Effect.mapError(failure)),
  add: ({ record: trip, ...draft }) =>
    request((client) =>
      client.tripComments.add({ payload: { trip, ...draft } }),
    ).pipe(Effect.scoped, Effect.mapError(failure)),
});
