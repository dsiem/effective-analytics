import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { JobRunId } from "@effective-analytics/databricks-jobs/contracts";
import { RouteReliabilityInput } from "@effective-analytics/taxi-contracts/route-reliability";

export const Message = UiSchema.TaggedEnum({
  OpenAnalysisForm: {},
  CloseAnalysisForm: {},
  AnalysisFieldChanged: {
    field: Schema.Literals(["baselineWeek", "comparisonWeek", "minimumTrips"]),
    value: Schema.String,
  },
  StartAnalysis: {},
  AnalysisSubmitted: { id: JobRunId },
  SubmissionFailed: { error: Notice },
  RefreshAnalysisHistory: {},
  RetryAnalysisStatus: {},
  RetryAnalysisReport: {},
  ReuseAnalysisInputs: { input: RouteReliabilityInput },
});
export type Message = typeof Message.Type;
