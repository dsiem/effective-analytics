import { AnalysisRequest } from "../../domain/explore-events";
import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "@effect/ui";
import {
  GpsEndpoint,
  MapCellSummary,
  MapSummary,
} from "@dsiem/taxi-contracts/map-dataset";
export const Message = UiSchema.TaggedEnum({
  RequestedAnalysis: AnalysisRequest,
  ClickedRetry: {},
  SelectedEndpoint: { endpoint: GpsEndpoint },
  LoadedGps: {
    key: Schema.String,
    result: Schema.Result(MapSummary, Notice),
  },
  GpsReady: {
    key: Schema.String,
    error: Notice,
    selectedCell: Schema.optionalKey(Schema.NullOr(MapCellSummary)),
  },
  GpsSelect: { id: Schema.NullOr(Schema.String) },
});
export type Message = typeof Message.Type;
