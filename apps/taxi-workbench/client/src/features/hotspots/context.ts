import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import type { GenieContext } from "@effective-analytics/taxi-contracts/genie";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type { Model } from "./model";
export function hotspotsContext(model: Model, filters: Filters): GenieContext {
  const { activity, selectedCell } = model;
  return {
    page: "map",
    title:
      model.endpoint === "pickup" ? "Pickup hotspots" : "Drop-off hotspots",
    ...(AsyncResult.isSuccess(activity) && !activity.waiting && !model.mapError
      ? {
          data: JSON.stringify({
            query: { filters, endpoint: model.endpoint },
            scope: activity.value.truncated
              ? "bounded-map-subset"
              : "complete-map-aggregation",
            selectedCellId: Option.getOrNull(model.selected),
            loadedCells: activity.value.loaded,
            totalCells: activity.value.totalCells,
            sampledAreas: activity.value.cells.length,
            endpoint: model.endpoint,
            matchingTrips: activity.value.matchingTrips,
            locatedTrips: activity.value.locatedTrips,
            shownTrips: activity.value.shownTrips,
            truncated: activity.value.truncated,
            resolution: 10,
            selectedArea: Option.getOrNull(selectedCell),
            topAreas: activity.value.cells.slice(0, 5),
            geography:
              "Hexagons aggregate actual GPS endpoints at H3 resolution 10. Cell centers are not individual trip locations. Date and ZIP filters apply to pickups.",
            queriedAt: activity.value.queriedAt,
          }),
        }
      : {}),
  };
}
