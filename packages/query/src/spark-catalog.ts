import { Effect, Schema } from "effect";
import { CatalogError, type CatalogField, fieldMismatch } from "./catalog.js";
import type { SourceAssumption } from "./planner-contracts.js";
import type { ExecuteOrdered } from "./spark-compute.js";
import { identifier, sparkParameterName, sqlTypeName } from "./sql-dialect.js";

const column = Schema.Struct({
  name: Schema.String,
  nullable: Schema.Boolean,
  type: Schema.Struct({
    name: Schema.String,
    precision: Schema.optionalKey(Schema.Int),
    scale: Schema.optionalKey(Schema.Int),
    collation: Schema.optionalKey(Schema.String),
  }),
});
export const TableMetadata = Schema.Struct({ columns: Schema.Array(column) });
export const describeResult = Schema.decodeUnknownEffect(
  Schema.Tuple([
    Schema.Struct({
      json_metadata: Schema.fromJsonString(TableMetadata),
    }),
  ]),
);

function mismatch(source: SourceAssumption, message: string) {
  return new CatalogError({
    source: `${source.domain}/${[source.database, ...source.table].join(".")}`,
    path: source.path,
    message,
  });
}

export const describeTable =
  <E>(execute: ExecuteOrdered<E>) =>
  (table: string) =>
    execute(
      `DESCRIBE TABLE EXTENDED IDENTIFIER(:${sparkParameterName(0)}) AS JSON`,
      [table],
    );

export function columnType({ type }: typeof column.Type) {
  return type.name.toLowerCase() === "decimal"
    ? `DECIMAL(${type.precision},${type.scale})`
    : type.name.toUpperCase();
}

export const catalogObservations = () =>
  new Map<string, ReadonlyMap<string, CatalogField>>();

export function validateSparkCatalog<E>(
  describe: (table: string) => Effect.Effect<readonly object[], E>,
  sources: readonly SourceAssumption[],
  shared?: ReturnType<typeof catalogObservations>,
) {
  return Effect.gen(function* () {
    const observations = shared ?? catalogObservations();
    for (const source of sources) {
      const table = [source.database, ...source.table]
        .map((name) => identifier("spark", name, source.path))
        .join(".");
      let columns = observations.get(table);
      if (!columns) {
        const rows = yield* describe(table);
        const [row] = yield* describeResult(rows).pipe(
          Effect.mapError(() =>
            mismatch(source, "Invalid Spark table metadata"),
          ),
        );
        columns = new Map(
          row.json_metadata.columns.map((field) => [
            field.name,
            {
              type: columnType(field),
              required: !field.nullable,
              compatibleCollation: field.type.collation === "UTF8_BINARY",
            },
          ]),
        );
        observations.set(table, columns);
      }
      if (
        source.access === "write" &&
        Object.values(source.fields).some(
          (field) =>
            field.sparkDecimal &&
            field.sparkDecimal !== sqlTypeName("spark", "numeric"),
        )
      )
        return yield* mismatch(
          source,
          "Non-default Spark decimal declarations are read-only",
        );
      const issue = fieldMismatch(
        source.fields,
        columns,
        "UTF8_BINARY collation",
        (field) => field.sparkDecimal ?? sqlTypeName("spark", field.sqlType),
      );
      if (issue) return yield* mismatch(source, issue);
      if (source.keys.length > 0) {
        return yield* mismatch(
          source,
          "Spark catalog metadata cannot verify enforced unique keys",
        );
      }
    }
  });
}
