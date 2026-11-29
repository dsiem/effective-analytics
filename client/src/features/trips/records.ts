import {
  recordInspector,
  recordList,
} from "@dsiem/workbench-ui/record-explorer";
import { Effect, Option, Schema, Stream } from "effect";
import { Filters } from "@dsiem/taxi-contracts/filters";
import {
  TripComment,
  TripCommentCursor,
} from "@dsiem/taxi-contracts/trip-comments";
import {
  Trip,
  TripSnapshot,
  TripSort,
  TripSummary,
} from "@dsiem/taxi-contracts/trips";
import { request } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import {
  AccessDenied,
  Notice,
  accessObservation,
} from "../../lib/request-state";

export const TripQuery = Schema.Struct({ filters: Filters, sort: TripSort });
const name = "Trip";

export const records = recordList({
  name,
  row: TripSummary,
  query: TripQuery,
  error: Notice,
  pages: ({ filters, sort }) =>
    Stream.suspend(() => {
      const visited = new Set<string>();
      return Stream.paginate(
        null,
        Effect.fnUntraced(function* (cursor: string | null) {
          const page = yield* request((client) =>
            cursor === null
              ? client.analytics.trips({ query: { ...filters, sort } })
              : client.analytics.tripPage({ params: { cursor } }),
          ).pipe(Effect.scoped, Effect.mapError(failure));
          if (page.nextCursor !== null) {
            if (visited.has(page.nextCursor))
              return yield* Effect.fail(
                "The server repeated a trip page. Try again.",
              );
            visited.add(page.nextCursor);
          }
          return [
            [{ rows: page.rows, hasMore: page.hasMoreMatches }],
            Option.fromNullishOr(page.nextCursor),
          ] as const;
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

export const inspection = recordInspector({
  name,
  row: TripSnapshot,
  detail: Schema.Result(Trip, AccessDenied),
  error: Notice,
  key: (row) => row.trip_id,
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
  comments: {
    note: TripComment,
    cursor: TripCommentCursor,
    isReadDenied: Schema.is(AccessDenied),
    snapshot: (row, observation) =>
      observation._tag === "Success" ? observation.success : row,
    list: ({ trip_id: tripId }, cursor) =>
      request((client) =>
        client.tripComments.list({
          query: cursor ? { tripId, cursor } : { tripId },
        }),
      ).pipe(Effect.scoped, Effect.mapError(failure)),
    post: (trip, id, body) =>
      request((client) =>
        client.tripComments.add({ payload: { trip, id, body } }),
      ).pipe(Effect.scoped, Effect.mapError(failure)),
  },
});
