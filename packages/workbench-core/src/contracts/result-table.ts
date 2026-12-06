import { Schema } from "effect";

export const ResultColumn = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["text", "number", "date"]),
});
export type ResultColumn = typeof ResultColumn.Type;

export const ResultTable = Schema.Struct({
  columns: Schema.Array(ResultColumn),
  rows: Schema.Array(Schema.Array(Schema.NullOr(Schema.String))),
  truncated: Schema.Boolean,
});
export type ResultTable = typeof ResultTable.Type;
