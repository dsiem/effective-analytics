import { Context, Effect, Layer } from "effect";
import type { UserIdentity } from "@effective-analytics/workbench-core/contracts";
import {
  StoredTripSnapshot,
  type TripComment,
  type TripCommentInput,
  type TripCommentSearch,
  type TripCommentCountSearch,
} from "@effective-analytics/taxi-contracts/trip-comments";
import { TripSnapshot } from "@effective-analytics/taxi-contracts/trips";
import { taxiCommentTable } from "./lakebase-schema.js";
import type { SqlClient } from "effect/sql/SqlClient";
import { Lakebase } from "./lakebase.js";
import * as RecordComments from "@effective-analytics/workbench-core/record-comments";

const makeTripComments = (sql: SqlClient) =>
  RecordComments.make(sql, {
    table: taxiCommentTable,
    snapshot: TripSnapshot,
    historicalSnapshot: StoredTripSnapshot,
    recordId: (trip) => trip.trip_id,
    readDeniedMessage: "The trip is in view. The comments are under lock.",
  });

const asTripComment = <T extends TripComment["trip"]>({
  record: trip,
  ...fields
}: Omit<TripComment, "trip"> & { readonly record: T }) => ({
  ...fields,
  trip,
});

const makeTripCommentsService = (database: typeof Lakebase.Service) => ({
  counts: ({ tripIds }: TripCommentCountSearch) =>
    database.use((sql) => makeTripComments(sql).counts(tripIds)),
  list: ({ tripId, ...rest }: TripCommentSearch) =>
    database
      .use((sql) => makeTripComments(sql).list({ recordId: tripId, ...rest }))
      .pipe(
        Effect.map(({ rows, nextCursor }) => ({
          rows: rows.map(asTripComment),
          nextCursor,
        })),
      ),
  add: ({ trip, ...draft }: TripCommentInput, author: UserIdentity | null) =>
    database
      .use((sql) =>
        makeTripComments(sql).add({ ...draft, record: trip }, author),
      )
      .pipe(Effect.map(asTripComment)),
});

export class TripComments extends Context.Service<
  TripComments,
  ReturnType<typeof makeTripCommentsService>
>()("app/TripComments") {
  static readonly layer = Layer.effect(
    TripComments,
    Effect.map(Lakebase, makeTripCommentsService),
  );
}
