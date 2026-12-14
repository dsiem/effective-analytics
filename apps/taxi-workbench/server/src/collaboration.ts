import { Context, Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import * as DataApi from "@effective-analytics/databricks-lakebase/data-api";
import {
  recordComments,
  savedFilters,
} from "@effective-analytics/databricks-lakebase/collaboration";
import {
  collaborationResponse,
  type CollaborationFailure,
} from "@effective-analytics/workbench-core/collaboration-http";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { TripSnapshot } from "@effective-analytics/taxi-contracts/trips";
import { Settings } from "./settings.js";
import { unavailable } from "./errors.js";

const asTrip = <A extends { readonly record: TripSnapshot }>({
  record: trip,
  ...rest
}: A) => ({ ...rest, trip });

const capabilities = Effect.all({
  comments: recordComments(TripSnapshot, (trip) => trip.trip_id),
  filters: savedFilters(Filters),
});
const connect = (url: string, localProfile?: string) =>
  capabilities.pipe(
    Effect.provide(
      DataApi.layer(url, localProfile === undefined ? {} : { localProfile }),
    ),
    Effect.mapError(() =>
      unavailable("lakebase", "Configure the Lakebase Data API URL."),
    ),
  );

export type Stores = Effect.Success<typeof capabilities>;

export class Collaboration extends Context.Service<
  Collaboration,
  ReturnType<typeof connect>
>()("app/Collaboration") {
  static layer = (development = false) =>
    Layer.effect(
      this,
      Effect.gen(function* () {
        const { appName, clientId, bindHost, profile, dataApiUrl } =
          yield* Settings;
        // Only the explicit --dev server can use the CLI. The local Apps proxy
        // also binds to loopback and always requires a forwarded user token.
        const local =
          development && bindHost === "127.0.0.1" && !appName && !clientId;
        // A missing endpoint disables collaboration without taking analytics offline.
        return Effect.fromResult(
          yield* Effect.result(
            connect(dataApiUrl, local ? profile : undefined),
          ),
        );
      }),
    );
}

export const CollaborationRoutes = Layer.unwrap(
  Effect.map(Collaboration, (stores) => {
    const handle = <A, E extends CollaborationFailure, R>(
      run: (stores: Stores) => Effect.Effect<A, E, R>,
    ) => collaborationResponse(Effect.flatMap(stores, run));

    return Layer.merge(
      HttpApiBuilder.group(AppApi, "tripComments", (handlers) =>
        handlers.handleAll({
          counts: ({ query }) =>
            handle(({ comments }) => comments.counts(query.tripIds)),
          list: ({ query: { tripId, ...search } }) =>
            handle(({ comments }) =>
              comments.list({ recordId: tripId, ...search }).pipe(
                Effect.map((page) => ({
                  ...page,
                  rows: page.rows.map(asTrip),
                })),
              ),
            ),
          add: ({ payload: { trip, ...draft } }) =>
            handle(({ comments }) =>
              comments.add({ ...draft, record: trip }).pipe(Effect.map(asTrip)),
            ),
        }),
      ),
      HttpApiBuilder.group(AppApi, "savedFilters", (handlers) =>
        handlers.handleAll({
          list: ({ query }) => handle(({ filters }) => filters.list(query)),
          save: ({ payload }) => handle(({ filters }) => filters.save(payload)),
          pin: ({ params, payload }) =>
            handle(({ filters }) => filters.pin({ ...params, ...payload })),
          remove: ({ params, query }) =>
            handle(({ filters }) =>
              filters
                .remove({ ...params, ...query })
                .pipe(Effect.as({ deleted: true as const })),
            ),
        }),
      ),
    );
  }),
);
