import { AsyncResult } from "effect/reactivity";
import { Option, Schema } from "effect";
import {
  GpsEndpoint,
  MapCellSummary,
  MapSummary,
} from "@effective-analytics/taxi-contracts/map-dataset";
import { Notice } from "../../lib/request-state";
export const Model = Schema.Struct({
  query: Schema.String,
  endpoint: GpsEndpoint,
  atlas: Schema.Boolean,
  showDensity: Schema.Boolean,
  activity: AsyncResult.Schema({ success: MapSummary, error: Notice }),
  revision: Schema.Int,
  selected: Schema.Option(Schema.String),
  selectedCell: Schema.Option(MapCellSummary),
  renderedKey: Schema.String,
  mapError: Notice,
});
export type Model = typeof Model.Type;
export const endpointName = (endpoint: GpsEndpoint) =>
  endpoint === "pickup" ? "pickups" : "drop-offs";
export const dataKey = (query: string, endpoint: GpsEndpoint, revision = 0) =>
  JSON.stringify([query, endpoint, revision]);
export const frameKey = (
  query: string,
  endpoint: GpsEndpoint,
  selected: string | null,
  revision = 0,
) => JSON.stringify([query, endpoint, selected, revision]);
export const init = (query = ""): Model => ({
  query,
  endpoint: "pickup",
  atlas: false,
  showDensity: true,
  activity: AsyncResult.initial(true),
  revision: 0,
  selected: Option.none(),
  selectedCell: Option.none(),
  renderedKey: "",
  mapError: "",
});
