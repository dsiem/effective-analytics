import { Schema } from "effect";

export const QueryRows = Schema.Array(
  Schema.Array(Schema.NullOr(Schema.String)),
);

export const queryRowsMatchMetadata = (
  rows: typeof QueryRows.Type,
  columnCount: number,
  totalRowCount: number | null | undefined,
) =>
  (totalRowCount == null || rows.length <= totalRowCount) &&
  rows.every((row) => row.length === columnCount);

export type GenieAttachment =
  | {
      readonly kind: "text";
      readonly attachmentId?: string;
      readonly content: string;
    }
  | {
      readonly kind: "suggested-questions";
      readonly attachmentId?: string;
      readonly payload: unknown;
    }
  | {
      readonly kind: "visualization";
      readonly attachmentId?: string;
      readonly payload: unknown;
    }
  | {
      readonly kind: "query";
      readonly attachmentId: string;
      readonly sql: string;
      readonly description?: string;
      readonly columns: ReadonlyArray<{
        readonly name: string;
        readonly typeName?: string;
        readonly typeText?: string;
      }>;
      readonly rows: typeof QueryRows.Type;
      readonly totalRowCount?: number;
      readonly truncated: boolean;
      readonly nextChunkIndex?: number;
    };

export const GenieAttachmentWarning = Schema.Struct({
  kind: Schema.Literal("unsupported-attachments"),
  count: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type GenieAttachmentWarning = typeof GenieAttachmentWarning.Type;

export interface GenieAnswer {
  readonly attachments: ReadonlyArray<GenieAttachment>;
  readonly warning?: GenieAttachmentWarning;
}

const numericTypes = new Set([
  "TINYINT",
  "SMALLINT",
  "INT",
  "INTEGER",
  "BIGINT",
  "BYTE",
  "SHORT",
  "LONG",
  "FLOAT",
  "REAL",
  "DOUBLE",
  "DECIMAL",
  "NUMERIC",
  "DEC",
]);
const dateTypes = new Set([
  "DATE",
  "TIMESTAMP",
  "TIMESTAMP_NTZ",
  "TIMESTAMP_LTZ",
  "TIMESTAMP_TZ",
]);

type Query = Extract<GenieAttachment, { kind: "query" }>;

function previewKind({
  column,
  index,
  rows,
}: {
  column: Query["columns"][number];
  index: number;
  rows: Query["rows"];
}): "number" | "date" | "text" {
  const sql = column.typeName?.trim() || column.typeText?.trim();
  if (!sql) return "text";
  const [type = ""] = sql.toUpperCase().split(/[ (]/, 1);
  // SQL floats may contain NaN and infinities, which range filters cannot compare.
  if (
    numericTypes.has(type) &&
    rows.every((row) => {
      const value = row[index];
      return value == null || Number.isFinite(Number(value));
    })
  )
    return "number";
  if (
    dateTypes.has(type) &&
    rows.every((row) => {
      const value = row[index];
      return value == null || Number.isFinite(Date.parse(value));
    })
  )
    return "date";
  return "text";
}

export function previewTable(query: Query) {
  const rows = query.rows.slice(0, 100);
  return {
    columns: query.columns.map((column, index) => ({
      name: column.name,
      kind: previewKind({ column, index, rows }),
    })),
    rows,
    truncated:
      query.truncated ||
      query.nextChunkIndex !== undefined ||
      query.rows.length > rows.length ||
      (query.totalRowCount ?? 0) > rows.length,
  };
}
