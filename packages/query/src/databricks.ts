import type { DatabricksClient } from "@effective-analytics/databricks-sql";
import type { SqlError } from "effect/sql/SqlError";
import { inlineCell, bindValue } from "./databricks-codec.js";
export { metricView } from "./metric-view.js";
export { metric } from "./metric.js";
import { sparkCapabilities, type SparkTarget } from "./planner.js";
import type { Compute } from "./spark.js";
import { type ExecuteOrdered, makeSpark } from "./spark-compute.js";

interface Catalogs {
  readonly catalogs: Readonly<Record<string, string>>;
}

type Client = DatabricksClient.DatabricksClient;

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
  const execute: ExecuteOrdered<SqlError> = (sql, values) =>
    client.unsafe(sql, values.map(bindValue));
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
