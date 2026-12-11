import { Context, Effect, Layer } from "effect";
import type { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type {
  GpsSearch,
  HotspotMap,
} from "@effective-analytics/taxi-contracts/map-dataset";
import type { Pattern } from "@effective-analytics/taxi-contracts/patterns";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import type {
  Trip,
  TripSearch,
} from "@effective-analytics/taxi-contracts/trips";
import type {
  InvalidRequest,
  ServiceUnavailable,
  OperationTimeout,
  PermissionDenied,
  TripNotFound,
} from "../errors.js";
import { Settings } from "../settings.js";
import { Warehouse } from "../warehouse.js";
import { makePatterns } from "./patterns.js";
import { makeOverview } from "./overview.js";
import { makeTaxiSnapshot } from "./snapshot.js";
import { makeHotspots } from "./hotspots.js";
import { makeTrips } from "./trips.js";

type WarehouseError =
  | ServiceUnavailable<"warehouse">
  | OperationTimeout<"warehouse">
  | PermissionDenied;

export class Analytics extends Context.Service<
  Analytics,
  {
    readonly metadata: Effect.Effect<
      typeof DatasetMetadata.Type,
      WarehouseError
    >;
    readonly overview: (
      filters: Filters,
    ) => Effect.Effect<Overview, WarehouseError>;
    readonly patterns: (
      filters: Filters,
    ) => Effect.Effect<readonly Pattern[], WarehouseError>;
    readonly trips: (
      search: TripSearch,
    ) => Effect.Effect<Uint8Array, WarehouseError>;
    readonly tripPage: (
      cursor: string,
    ) => Effect.Effect<Uint8Array, WarehouseError | InvalidRequest>;
    readonly tripDetails: (
      tripId: Trip["trip_id"],
    ) => Effect.Effect<Trip, WarehouseError | TripNotFound>;
    readonly hotspots: (
      search: typeof GpsSearch.Type,
    ) => Effect.Effect<HotspotMap, WarehouseError>;
  }
>()("app/Analytics") {
  static readonly layer = Layer.effect(
    Analytics,
    Effect.gen(function* () {
      const warehouse = yield* Warehouse;
      const { tripSnapshotTable } = yield* Settings;
      const snapshot = makeTaxiSnapshot(warehouse, tripSnapshotTable);
      const { metadata, overview } = yield* makeOverview(snapshot);
      const { trips, tripPage, tripDetails } = yield* makeTrips(snapshot);
      const hotspots = yield* makeHotspots(snapshot);
      return {
        metadata,
        overview,
        patterns: makePatterns(snapshot),
        trips,
        tripPage,
        tripDetails,
        hotspots,
      };
    }),
  );
}
