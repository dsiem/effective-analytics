import { Context, Effect, Layer } from "effect";
import type { UserIdentity } from "@dsiem/workbench-core/contracts";
import type {
  TripComment,
  TripCommentInput,
  TripCommentSearch,
  TripCommentCountSearch,
} from "@dsiem/taxi-contracts/trip-comments";
import { TripSnapshot } from "@dsiem/taxi-contracts/trips";
import { taxiCommentTable } from "./lakebase-schema.js";
import type { SqlClient } from "effect/sql/SqlClient";
import { Settings } from "./settings.js";
import { Lakebase, type UseLakebase } from "./lakebase.js";
import * as RecordComments from "@dsiem/workbench-core/record-comments";

const makeTripComments = (sql: SqlClient) =>
  RecordComments.make(sql, {
    table: taxiCommentTable,
    snapshot: TripSnapshot,
    recordId: (trip) => trip.trip_id,
    readDeniedMessage: "The trip is in view. The comments are under lock.",
  });

type Stored = Omit<TripComment, "trip"> & { readonly record: TripSnapshot };
const asTripComment = ({ record: trip, ...fields }: Stored): TripComment => ({
  ...fields,
  trip,
});

const makeTripCommentsService = (use: UseLakebase) => ({
  counts: ({ tripIds }: TripCommentCountSearch) =>
    use((sql) => makeTripComments(sql).counts(tripIds)),
  list: ({ tripId, ...rest }: TripCommentSearch) =>
    use((sql) =>
      makeTripComments(sql).list({ recordId: tripId, ...rest }),
    ).pipe(
      Effect.map(({ rows, nextCursor }) => ({
        rows: rows.map(asTripComment),
        nextCursor,
      })),
    ),
  add: ({ trip, ...draft }: TripCommentInput, author: UserIdentity | null) =>
    use((sql) =>
      makeTripComments(sql).add({ ...draft, record: trip }, author),
    ).pipe(Effect.map(asTripComment)),
});

export class TripComments extends Context.Service<
  TripComments,
  ReturnType<typeof makeTripCommentsService>
>()("app/TripComments") {
  static readonly layer = Layer.effect(
    TripComments,
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const { auth } = yield* Settings;
      return makeTripCommentsService(database(auth.tripComments));
    }),
  );
}
