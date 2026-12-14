import { Effect } from "effect";
import { describeTable, describeResult } from "./spark-catalog.js";
import { identifier, validMetricPart } from "./sql-dialect.js";
import { CatalogError } from "./catalog.js";
export { TableMetadata, columnType } from "./spark-catalog.js";
import type { DatabricksClient } from "@effective-analytics/databricks-sql";
import type { SqlError } from "effect/sql/SqlError";
import { inlineCell, bindValue } from "./databricks-codec.js";
export { metric } from "./metric.js";
import { sparkCapabilities, type SparkTarget } from "./planner.js";
import type { Compute } from "./spark.js";
import { type ExecuteOrdered, makeSpark } from "./spark-compute.js";

interface Catalogs {
  readonly catalogs: Readonly<Record<string, string>>;
}

type Client = DatabricksClient.DatabricksClient;

const executor =
  (client: Client): ExecuteOrdered<SqlError> =>
  (sql, values) =>
    client.unsafe(sql, values.map(bindValue));

/** Read just the column metadata used by Spark planning, without sampling rows. */
export function describe(
  client: Client,
  table: readonly [string, string, string],
) {
  const invalid = (message: string) =>
    new CatalogError({ source: table.join("."), path: [], message });
  return Effect.gen(function* () {
    if (!table.every(validMetricPart))
      return yield* invalid("Invalid table identifier");
    const name = table.map((part) => identifier("spark", part, [])).join(".");
    const rows = yield* describeTable(executor(client))(name);
    const [row] = yield* describeResult(rows).pipe(
      Effect.mapError(() => invalid("Invalid Spark table metadata")),
    );
    return row.json_metadata;
  });
}

/** A catalog mapping selects the read-only Spark defaults. */
export function make(
  client: Client,
  config: Catalogs,
): Compute<"databricks", SqlError>;
export function make<const Target extends string>(
  client: Client,
  config: SparkTarget & { readonly id: Target },
): Compute<Target, SqlError>;
export function make<const Target extends string>(
  client: Client,
  config: Catalogs | (SparkTarget & { readonly id: Target }),
) {
  const execute = executor(client);
  if (!("catalogs" in config)) return makeSpark(execute, config, inlineCell);
  return makeSpark(
    execute,
    {
      id: "databricks",
      dialect: "spark",
      access: "read-only",
      capabilities: sparkCapabilities,
      domains: Object.entries(config.catalogs).map(([domain, database]) => ({
        domain,
        database,
      })),
    },
    inlineCell,
  );
}
