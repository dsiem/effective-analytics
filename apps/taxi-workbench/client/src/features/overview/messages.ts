import { UiSchema } from "effect/ui";
import { AnalysisRequest } from "../../domain/explore-events";
import { Day } from "@effective-analytics/taxi-contracts/schema";
import { Series } from "./model";
export const Message = UiSchema.TaggedEnum({
  SelectedMetric: { series: Series },
  SelectedDay: { day: Day },
  Cancel: {},
  FiltersChanged: {},
  ClickedRetry: {},
  RequestedAnalysis: AnalysisRequest,
});
export type Message = typeof Message.Type;
