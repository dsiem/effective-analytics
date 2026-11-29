import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "@effect/ui";
import { AnalysisInput, JobRunId } from "@dsiem/taxi-contracts/analysis-runs";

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
  ReuseAnalysisInputs: { input: AnalysisInput },
});
export type Message = typeof Message.Type;
