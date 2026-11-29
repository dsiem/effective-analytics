import { AsyncResult } from "effect/reactivity";
import { Result, Option } from "effect";
import { UiStruct } from "@effect/ui";
import type { Message } from "./messages";
import { dataKey, frameKey, type Model } from "./model";
import type { MapData } from "./mount";

type MapLocation = Pick<MapData, "query" | "filters">;

export function reloadGps(model: Model): Model {
  return UiStruct.evolve(model, {
    selected: Option.none,
    selectedCell: Option.none,
    revision: (revision) => revision + 1,
    renderedKey: "",
    mapError: "",
    activity: AsyncResult.initial(true),
  });
}
export function updateGps(
  model: Model,
  message: Exclude<Message, { _tag: "RequestedAnalysis" }>,
  location: MapLocation,
): Model {
  switch (message._tag) {
    case "ClickedRetry":
      return reloadGps(model);
    case "SelectedEndpoint":
      return message.endpoint === model.endpoint
        ? model
        : reloadGps({ ...model, endpoint: message.endpoint });
    case "LoadedGps": {
      if (
        message.key !== dataKey(location.query, model.endpoint, model.revision)
      )
        return model;
      return UiStruct.evolve(model, {
        activity: Result.match(message.result, {
          onSuccess: AsyncResult.success,
          onFailure: AsyncResult.fail,
        }),
        renderedKey: "",
        mapError: "",
        selected: Option.none,
        selectedCell: Option.none,
      });
    }
    case "GpsReady":
      return message.key !==
        frameKey(
          location.query,
          model.endpoint,
          Option.getOrNull(model.selected),
          model.revision,
        )
        ? model
        : UiStruct.evolve(model, {
            renderedKey: message.error ? "" : message.key,
            mapError: message.error,
            selectedCell: (selectedCell) =>
              message.selectedCell === undefined
                ? selectedCell
                : Option.fromNullishOr(message.selectedCell),
          });
    case "GpsSelect": {
      if (
        AsyncResult.isWaiting(model.activity) ||
        Option.getOrNull(model.selected) === message.id
      )
        return model;
      const summary = Option.getOrUndefined(AsyncResult.value(model.activity));
      return UiStruct.evolve(model, {
        selected: Option.fromNullishOr(message.id),
        selectedCell: Option.fromNullishOr(
          summary?.cells.find((cell) => cell.id === message.id),
        ),
      });
    }
  }
}
