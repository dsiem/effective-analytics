import { Schema } from "effect";
import { GenieContext } from "@effective-analytics/taxi-contracts/genie";

export const AnalysisRequest = {
  context: Schema.NullOr(GenieContext),
  question: Schema.NullOr(Schema.String),
};
