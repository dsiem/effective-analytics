import { Schema } from "effect";
import { GenieContext } from "@dsiem/taxi-contracts/genie";

export const AnalysisRequest = {
  context: Schema.NullOr(GenieContext),
  question: Schema.NullOr(Schema.String),
};
