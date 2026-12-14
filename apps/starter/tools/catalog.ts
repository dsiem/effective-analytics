import { Config, Data, Effect, Option, Schema } from "effect";
import { readFile } from "node:fs/promises";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { warehouseSession } from "@effective-analytics/databricks-sql/warehouse";
import { Spark } from "@effective-analytics/query";
import {
  columnType,
  describe,
  TableMetadata,
} from "@effective-analytics/query/databricks";

export class Problem extends Data.TaggedError("Problem")<{ message: string }> {}
export const problem = (message: string) => new Problem({ message });

type Table = readonly [string, string, string];
export const tableName = (input: string): Table => {
  const parts = input.split(".");
  const [catalog, schema, table] = parts;
  if (
    !catalog ||
    !schema ||
    !table ||
    parts.length !== 3 ||
    parts.some(
      (part) =>
        !Spark.isIdentifier(part) || !part.trim() || /[\p{Cc}]/u.test(part),
    )
  ) {
    throw problem(
      "Use a three-part table name, for example main.sales.orders.",
    );
  }
  return [catalog, schema, table];
};

export const loadMetadata = (table: Table, file?: string) =>
  Effect.gen(function* () {
    if (file !== undefined) {
      const json = yield* Effect.tryPromise({
        try: () => readFile(file, "utf8"),
        catch: () => problem(`Cannot read ${file}.`),
      });
      return yield* Schema.decodeEffect(Schema.fromJsonString(TableMetadata))(
        json,
      ).pipe(
        Effect.mapError(() =>
          problem(
            "Expected DESCRIBE TABLE AS JSON metadata with columns, types and nullability.",
          ),
        ),
      );
    }
    const host = yield* Config.NonEmptyString("DATABRICKS_HOST");
    const warehouseId = yield* Config.NonEmptyString("DATABRICKS_WAREHOUSE_ID");
    const token = yield* Config.option(Config.Redacted("DATABRICKS_TOKEN"));
    const profile = yield* Config.String("DATABRICKS_CONFIG_PROFILE").pipe(
      Config.withDefault(""),
    );
    const credentials = Option.isSome(token)
      ? { token: token.value }
      : { profile };
    return yield* DatabricksClient.DatabricksClient.use((client) =>
      describe(client, table),
    ).pipe(
      Effect.provide(
        warehouseSession({ host, warehouseId }).asApp(credentials),
      ),
      Effect.mapError(() =>
        problem(
          "Could not describe this table. Check the workspace, CLI profile, warehouse access and table grants.",
        ),
      ),
    );
  }).pipe(
    Effect.catchTag("ConfigError", () =>
      Effect.fail(
        problem(
          "Set DATABRICKS_HOST and DATABRICKS_WAREHOUSE_ID or supply --schema <file>.",
        ),
      ),
    ),
  );

function describeField(
  column: (typeof TableMetadata.Type.columns)[number],
  index: number,
) {
  const { name, type } = column;
  const key = JSON.stringify(name);
  const label = columnType(column);
  const subset = "Use --columns to select a subset or cast in a view.";
  const sequence = `((i * ${(2 * index + 3) % 17 || 1} + ${index}) % 17 + 1)`;
  switch (label) {
    case "STRING": {
      if (type.collation !== "UTF8_BINARY")
        throw problem(
          type.collation === undefined
            ? `${key} is missing text collation. For synthetic --schema files use "type": {"name":"string","collation":"UTF8_BINARY"}. Verify the actual collation before deployment.`
            : `${key} needs UTF8_BINARY text collation. ${subset}`,
        );
      if (/(^|_)id$/i.test(name))
        return ["text", '"ID-" + (1001 + i)'] as const;
      if (/^region$/i.test(name))
        return ["text", '["North", "South", "East", "West"][i % 4]!'] as const;
      if (/^channel$/i.test(name))
        return ["text", '["Web", "Store", "Partner"][i % 3]!'] as const;
      return [
        "text",
        `${key} + " " + (Math.floor(i / ${index + 1}) % 4 + 1)`,
      ] as const;
    }
    case "BOOLEAN":
      return ["bool", `(i + ${index}) % 3 !== 0`] as const;
    case "INT":
      return ["int4", /(^|_)id$/i.test(name) ? "i + 1" : sequence] as const;
    case "BIGINT":
      return [
        "int8",
        /(^|_)id$/i.test(name)
          ? "BigInt(i + 1001)"
          : `BigInt(${sequence} * 125)`,
      ] as const;
    case "DOUBLE":
      return ["double", `${sequence} * 1.25`] as const;
    case "DATE":
      return [
        "date",
        '"2026-01-" + String(i % 28 + 1).padStart(2, "0")',
      ] as const;
    case "TIMESTAMP_NTZ":
      return [
        "timestamp",
        '"2026-01-01 08:" + String(i % 60).padStart(2, "0") + ":00"',
      ] as const;
  }
  if (type.name.toLowerCase() === "decimal") {
    const { precision, scale } = type;
    if (
      precision === undefined ||
      scale === undefined ||
      precision < 1 ||
      precision > 38 ||
      scale < 0 ||
      scale > precision
    )
      throw problem(
        `${key} needs DECIMAL precision 1–38 and scale 0–precision. ${subset}`,
      );
    const scalar = `sparkDecimal(${precision}, ${scale})`;
    const whole =
      precision === scale
        ? "0"
        : precision - scale === 1
          ? "(i % 10)"
          : sequence;
    const value = scale
      ? `String(${whole}) + "." + String((i * 37 + ${index}) % 100).padStart(2, "0").slice(0, ${scale}).padEnd(${scale}, "0")`
      : `String(${whole})`;
    return [scalar, value] as const;
  }
  throw problem(
    `${key} has unsupported type ${JSON.stringify(label)}. ${subset}`,
  );
}

export function render(
  table: Table,
  metadata: typeof TableMetadata.Type,
  selected?: string,
  relation = "Records",
) {
  if (
    !/^[A-Z][A-Za-z0-9_]*$/.test(relation) ||
    relation === "Q" ||
    relation === "Scalar"
  )
    throw problem(
      "Choose a relation name like Hubs, starting with a capital letter. Q and Scalar are reserved.",
    );
  const columns = new Map(
    metadata.columns.map((column) => [column.name, column]),
  );
  if (columns.size !== metadata.columns.length || !columns.size)
    throw problem("Expected a non-empty table with unique columns.");
  const names =
    selected === undefined
      ? [...columns.keys()]
      : selected.split(",").map((key) => key.trim());
  if (new Set(names).size !== names.length)
    throw problem("Select each column once.");
  const fields: string[] = [];
  const samples: string[] = [];
  let dimension: string | undefined;
  for (const name of names) {
    const column = columns.get(name);
    const key = JSON.stringify(name);
    if (
      !column ||
      !Spark.isIdentifier(name) ||
      Object.hasOwn(Object.prototype, name) ||
      /[\p{Cc}]/u.test(name)
    )
      throw problem(
        `Unknown or unsupported column ${key}. Select other fields with --columns.`,
      );
    const [scalar, value] = describeField(column, fields.length);
    if (scalar === "text" && !/(^|_)id$/i.test(name)) dimension ??= name;
    const field = "Scalar." + scalar;
    fields.push(
      `  ${key}: ${column.nullable ? "Scalar.nullable(" + field + ")" : field},`,
    );
    samples.push(
      `  ${key}: ${column.nullable ? "i % 11 === 7 ? null : " : ""}${value},`,
    );
  }
  return {
    dimension: dimension ?? names[0]!,
    fields: `import { Q, Scalar } from "@effective-analytics/query";

export const ${relation} = Q.relation("${relation}", {
${fields.join("\n")}
});
`,
    data: `import type { SourceRow } from "./report.js";

export const table = ${JSON.stringify(table)} as const;

export const sample = Array.from({ length: 48 }, (_, i) => ({
${samples.join("\n")}
})) satisfies SourceRow[];
`,
  };
}
