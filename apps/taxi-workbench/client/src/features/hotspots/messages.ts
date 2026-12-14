import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import {
  GpsEndpoint,
  MapCellSummary,
  MapSummary,
} from "@effective-analytics/taxi-contracts/map-dataset";
export const Message = UiSchema.TaggedEnum({
  RequestedAnalysis: {},
  ChangedQuery: { query: Schema.String },
  ClickedRetry: {},
  Cancel: { key: Schema.String },
  SelectedEndpoint: { endpoint: GpsEndpoint },
  ToggledDensity: {},
  LoadedGps: {
    key: Schema.String,
    result: Schema.Result(MapSummary, Notice),
  },
  GpsReady: {
    key: Schema.String,
    error: Notice,
    selectedCell: Schema.optionalKey(Schema.NullOr(MapCellSummary)),
  },
  GpsSelect: { key: Schema.String, id: Schema.NullOr(Schema.String) },
});
export type Message = typeof Message.Type;
