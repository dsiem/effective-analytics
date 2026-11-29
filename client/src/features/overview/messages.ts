import { UiSchema } from "@effect/ui";
import { AnalysisRequest } from "../../domain/explore-events";
import { Series } from "./model";
export const Message = UiSchema.TaggedEnum({
  SelectedMetric: { series: Series },
  ClickedRetry: {},
  RequestedAnalysis: AnalysisRequest,
});
export type Message = typeof Message.Type;
