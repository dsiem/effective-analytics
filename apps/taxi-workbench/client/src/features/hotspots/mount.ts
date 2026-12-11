import type { ApiClient } from "../../lib/api-client";
import { Effect, Queue, Schema, Stream, SubscriptionRef } from "effect";
import { Mount } from "effect/ui";
import { GpsEndpoint } from "@effective-analytics/taxi-contracts/map-dataset";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { Message as M } from "./messages";

export const hotspotsHostId = "gps-density-map";
const MapData = Schema.Struct({
  query: Schema.String,
  filters: Filters,
  endpoint: GpsEndpoint,
  showDensity: Schema.Boolean,
  revision: Schema.Int,
  key: Schema.String,
  waiting: Schema.Boolean,
  selected: Schema.NullOr(Schema.String),
});
export type MapData = typeof MapData.Type;
export type MapEvent =
  | ReturnType<typeof M.LoadedGps>
  | ReturnType<typeof M.GpsReady>
  | ReturnType<typeof M.GpsSelect>;
export const HotspotsMount = Mount.makeStream(
  "HotspotsMap",
  { args: MapData.fields },
  (element: HTMLElement, initial, changes) =>
    Stream.callback<MapEvent, never, ApiClient>((queue) =>
      Effect.gen(function* () {
        const inputs = yield* SubscriptionRef.make<MapData>(initial);
        yield* Stream.runForEach(changes, (data) =>
          SubscriptionRef.set(inputs, data),
        ).pipe(Effect.forkScoped);
        yield* Effect.gen(function* () {
          const renderer = yield* Effect.tryPromise({
            try: () => import("./renderer"),
            catch: () => "Unable to load the hotspot map. Try again.",
          });
          yield* renderer.mountHotspotsMap(element, inputs, queue);
        }).pipe(
          Effect.catch((error) =>
            Effect.gen(function* () {
              const latest = yield* SubscriptionRef.get(inputs);
              Queue.offerUnsafe(queue, M.GpsReady({ key: latest.key, error }));
            }),
          ),
        );
      }),
    ),
);
