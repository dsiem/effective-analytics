import { Context, Effect, Layer } from "effect";
import type { DatasetMetadata } from "@dsiem/taxi-contracts/dataset";
import type { Filters } from "@dsiem/taxi-contracts/filters";
import type { GpsSearch, TripMap } from "@dsiem/taxi-contracts/map-dataset";
import type { Overview } from "@dsiem/taxi-contracts/overview";
import type { Trip, TripSearch } from "@dsiem/taxi-contracts/trips";
import type {
  InvalidRequest,
  ServiceUnavailable,
  OperationTimeout,
  PermissionDenied,
  TripNotFound,
} from "../errors.js";
import { Settings } from "../settings.js";
import { Warehouse } from "../warehouse.js";
import { makeMetadata, makeOverview } from "./overview.js";
import { makeTaxiSnapshot } from "./snapshot.js";
import { makeTripMap } from "./trip-map.js";
import { makeTripDetails, makeTrips } from "./trips.js";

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
    readonly trips: (
      search: TripSearch,
    ) => Effect.Effect<Uint8Array, WarehouseError>;
    readonly tripPage: (
      cursor: string,
    ) => Effect.Effect<Uint8Array, WarehouseError | InvalidRequest>;
    readonly tripDetails: (
      tripId: Trip["trip_id"],
    ) => Effect.Effect<Trip, WarehouseError | TripNotFound>;
    readonly tripMap: (
      search: typeof GpsSearch.Type,
    ) => Effect.Effect<TripMap, WarehouseError>;
  }
>()("app/Analytics") {
  static readonly layer = Layer.effect(
    Analytics,
    Effect.gen(function* () {
      const warehouse = yield* Warehouse;
      const { auth, tripSnapshotTable } = yield* Settings;
      const snapshots = {
        app: makeTaxiSnapshot(warehouse, tripSnapshotTable, "app"),
        user: makeTaxiSnapshot(warehouse, tripSnapshotTable, "user"),
      };
      const metadata = yield* makeMetadata(snapshots[auth.metadata]);
      const overview = yield* makeOverview(snapshots[auth.overview]);
      const { trips, tripPage } = yield* makeTrips(snapshots[auth.trips]);
      const tripDetails = makeTripDetails(snapshots[auth.tripDetails]);
      const tripMap = yield* makeTripMap(snapshots[auth.tripMap]);
      return { metadata, overview, trips, tripPage, tripDetails, tripMap };
    }),
  );
}
