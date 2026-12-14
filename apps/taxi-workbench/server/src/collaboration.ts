import { Context, Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import * as DataApi from "@effective-analytics/lakehouse/lakebase/data-api";
import {
  RecordComments,
  SavedFilters,
} from "@effective-analytics/lakehouse/lakebase/collaboration";
import { collaborationResponse as respond } from "@effective-analytics/workbench-core/collaboration-http";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { TripSnapshot } from "@effective-analytics/taxi-contracts/trips";
import { Settings } from "./settings.js";
import { unavailable } from "./errors.js";

const asTrip = <A extends { readonly record: TripSnapshot }>({
  record: trip,
  ...rest
}: A) => ({ ...rest, trip });

const connect = (url: string, localProfile?: string) =>
  DataApi.connect(url, localProfile === undefined ? {} : { localProfile }).pipe(
    Effect.map((database) => ({
      comments: RecordComments.make({
        database,
        record: TripSnapshot,
        recordId: (trip) => trip.trip_id,
      }),
      filters: SavedFilters.make({ database, filters: Filters }),
    })),
    Effect.mapError(() =>
      unavailable("lakebase", "Configure the Lakebase Data API URL."),
    ),
  );

export type Stores = Effect.Success<ReturnType<typeof connect>>;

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
    const use = <A, E, R>(run: (stores: Stores) => Effect.Effect<A, E, R>) =>
      Effect.flatMap(stores, run);

    return Layer.merge(
      HttpApiBuilder.group(AppApi, "tripComments", (handlers) =>
        handlers.handleAll({
          counts: ({ query }) =>
            respond(use(({ comments }) => comments.counts(query.tripIds))),
          list: ({ query: { tripId, ...search } }) =>
            respond(
              use(({ comments }) =>
                comments.list({ recordId: tripId, ...search }),
              ).pipe(
                Effect.map((page) => ({
                  ...page,
                  rows: page.rows.map(asTrip),
                })),
              ),
            ),
          add: ({ payload: { trip, ...draft } }) =>
            respond(
              use(({ comments }) =>
                comments.add({ ...draft, record: trip }),
              ).pipe(Effect.map(asTrip)),
            ),
        }),
      ),
      HttpApiBuilder.group(AppApi, "savedFilters", (handlers) =>
        handlers.handleAll({
          list: ({ query }) =>
            respond(use(({ filters }) => filters.list(query))),
          save: ({ payload }) =>
            respond(use(({ filters }) => filters.save(payload))),
          pin: ({ params, payload }) =>
            respond(use(({ filters }) => filters.pin(params.id, payload))),
          remove: ({ params, query }) =>
            respond(
              use(({ filters }) =>
                filters.remove(params.id, query.version),
              ).pipe(Effect.as({ deleted: true as const })),
            ),
        }),
      ),
    );
  }),
);
