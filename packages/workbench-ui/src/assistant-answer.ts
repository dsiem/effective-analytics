import { Schema } from "effect";
import { ResultTable } from "@effective-analytics/workbench-core/contracts";

export const AssistantAnswer = Schema.Struct({
  continuation: Schema.String,
  text: Schema.Array(Schema.String),
  tables: Schema.Array(ResultTable),
});
