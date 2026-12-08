import { Schema } from "effect";

const ColumnKind = Schema.Literals(["text", "number", "date"]);
export type ColumnKind = typeof ColumnKind.Type;

export const LocalTableData = Schema.Struct({
  columns: Schema.Array(
    Schema.Struct({ name: Schema.String, kind: ColumnKind }),
  ),
  rows: Schema.Array(Schema.Array(Schema.NullOr(Schema.String))),
  truncated: Schema.optionalKey(Schema.Boolean),
});
export type LocalTableData = typeof LocalTableData.Type;
