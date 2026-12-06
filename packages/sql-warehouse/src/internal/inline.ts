import { Effect, Schema } from "effect";
import type { SqlError } from "effect/sql/SqlError";
import type { Read } from "../ResultPage.js";
import { failure, StatementResponse } from "./protocol.js";

const ChunkInfo = Schema.Struct({
  chunk_index: Schema.optional(Schema.Natural),
  row_count: Schema.optional(Schema.Natural),
  row_offset: Schema.optional(Schema.Natural),
});
const Manifest = Schema.Struct({
  format: Schema.String,
  total_chunk_count: Schema.Natural,
  total_row_count: Schema.optional(Schema.Natural),
  truncated: Schema.optional(Schema.Boolean),
  chunks: Schema.optional(
    Schema.Array(
      Schema.Struct({
        ...ChunkInfo.fields,
        chunk_index: Schema.Natural,
      }),
    ),
  ),
  schema: Schema.optional(
    Schema.Struct({
      column_count: Schema.optional(Schema.Natural),
      columns: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            position: Schema.optional(Schema.Natural),
          }),
        ),
      ),
    }),
  ),
});

const Chunk = Schema.Struct({
  ...ChunkInfo.fields,
  external_links: Schema.optional(Schema.Never),
  data_array: Schema.optional(
    Schema.Array(Schema.Array(Schema.NullOr(Schema.String))),
  ),
  next_chunk_index: Schema.optional(Schema.Natural),
});

const mismatches = (expected: number | undefined, actual: number) =>
  expected !== undefined && expected !== actual;

export const InlineStatementResponse = Schema.Struct({
  ...StatementResponse.fields,
  manifest: Schema.optional(Manifest),
});

const isChunk = Schema.is(Chunk);

type Values = ReadonlyArray<string | null>;
export type ProjectRows<Row> = (
  columns: ReadonlyArray<string>,
) => Effect.Effect<
  (rows: ReadonlyArray<Values>) => ReadonlyArray<Row>,
  SqlError
>;

export const namedRows: ProjectRows<Record<string, string | null>> = (
  columns,
) =>
  new Set(columns).size !== columns.length
    ? Effect.fail(failure("Duplicate inline JSON column names", "manifest"))
    : Effect.succeed((rows) =>
        rows.map((row) =>
          Object.fromEntries(
            columns.map((name, index) => [name, row[index] ?? null]),
          ),
        ),
      );

export const positionalRows: ProjectRows<Values> = () =>
  Effect.succeed((rows) => rows);

const validateManifest = (
  manifest: typeof Manifest.Type | undefined,
  rowLimit: number | undefined,
) =>
  Effect.gen(function* () {
    if (manifest?.format !== "JSON_ARRAY")
      return yield* Effect.fail(
        failure("Expected inline JSON manifest", "manifest"),
      );

    const count = manifest.total_chunk_count;
    const truncated = manifest.truncated ?? false;
    if (rowLimit === undefined && truncated)
      return yield* Effect.fail(
        failure("Truncated inline JSON results", "manifest"),
      );
    if (
      rowLimit !== undefined &&
      ((truncated && manifest.total_row_count !== rowLimit) ||
        (manifest.total_row_count !== undefined &&
          manifest.total_row_count > rowLimit))
    )
      return yield* Effect.fail(
        failure(
          "Expected inline JSON results within the row limit",
          "manifest",
        ),
      );
    if (count === 0 && mismatches(manifest.total_row_count, 0))
      return yield* Effect.fail(
        failure("Missing inline JSON chunks", "manifest"),
      );

    const total = count === 0 ? 0 : manifest.total_row_count;
    const columns = manifest.schema?.columns;
    if (
      (!columns && rowLimit === undefined && total !== 0) ||
      (columns && mismatches(manifest.schema?.column_count, columns.length)) ||
      columns?.some((column, index) => mismatches(column.position, index))
    )
      return yield* Effect.fail(
        failure("Invalid inline JSON columns", "manifest"),
      );
    return { count, truncated, total, columns, chunks: manifest.chunks };
  });

export const readInline = <Row>(
  { manifest, result }: typeof InlineStatementResponse.Type,
  fetchChunk: (index: number) => Effect.Effect<unknown, SqlError>,
  project: ProjectRows<Row>,
  rowLimit?: number,
): Read<Row, SqlError> =>
  Effect.gen(function* () {
    const { count, truncated, total, columns, chunks } =
      yield* validateManifest(manifest, rowLimit);
    const projectRows = yield* project(
      columns?.map((column) => column.name) ?? [],
    );
    const byIndex = new Map(chunks?.map((chunk) => [chunk.chunk_index, chunk]));

    const width = columns?.length;
    const maxRows = total ?? rowLimit;

    function fetchPage(index: number, offset: number): Read<Row, SqlError> {
      return fetchChunk(index).pipe(
        Effect.flatMap((input) => read(input, index, offset)),
      );
    }

    function read(
      input: unknown,
      index: number,
      offset: number,
    ): Read<Row, SqlError> {
      const info = byIndex.get(index);
      const last = index + 1 >= count;
      if (!isChunk(input))
        return Effect.fail(failure("Invalid inline JSON chunk", "decodeJson"));
      const rows = input.data_array ?? [];
      if (
        (input.data_array === undefined &&
          (input.row_count ?? info?.row_count ?? total) !== 0) ||
        mismatches(input.chunk_index, index) ||
        mismatches(input.row_offset, offset) ||
        mismatches(info?.row_offset, offset) ||
        mismatches(input.row_count, rows.length) ||
        mismatches(info?.row_count, rows.length) ||
        (input.next_chunk_index !== undefined &&
          (last || input.next_chunk_index !== index + 1))
      ) {
        return Effect.fail(
          failure(
            "Inline JSON chunk does not match result metadata",
            "decodeJson",
          ),
        );
      }
      const end = offset + rows.length;
      if (
        (maxRows !== undefined && end > maxRows) ||
        (last && mismatches(total, end))
      ) {
        return Effect.fail(
          failure(
            "Inline JSON row count does not match manifest",
            "decodeJson",
          ),
        );
      }
      if (width === undefined && rows.length > 0)
        return Effect.fail(failure("Invalid inline JSON columns", "manifest"));
      if (rows.some((row) => row.length !== width)) {
        return Effect.fail(
          failure("Invalid inline JSON row width", "decodeJson"),
        );
      }
      return Effect.succeed({
        rows: projectRows(rows),
        truncated,
        next: last ? null : fetchPage(index + 1, end),
      });
    }

    if (result === undefined) {
      if (count === 0) return { rows: [], truncated, next: null };
      if (rowLimit === undefined) return yield* fetchPage(0, 0);
    }
    return yield* read(result, 0, 0);
  });
