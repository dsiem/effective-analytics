import { Config, Effect } from "effect";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { lakehouse, type ProxyHeaders } from "@effective-analytics/lakehouse";
import {
  Compute,
  duckdbCapabilities,
  Provider,
  Q,
} from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { Records } from "./fields.js";
import { sample, table } from "./data.js";

export const localCompute = Effect.gen(function* () {
  const { makeClient } = yield* Effect.promise(
    () => import("@effective-analytics/query/duckdb"),
  );
  return Compute.make(yield* makeClient(), {
    database: "memory",
    target: {
      dialect: "duckdb",
      id: "local",
      access: "read-only",
      capabilities: duckdbCapabilities,
      domains: [],
    },
  });
});

export const local = Effect.gen(function* () {
  const compute = yield* localCompute;
  const provider = Provider.bind(Records, Q.values(Records.fields, sample));
  return { run: compute.run, provider };
});

type Query<A, E, R> = (
  session: Effect.Success<typeof local>,
) => Effect.Effect<A, E, R>;

export const makeReader = Effect.gen(function* () {
  const mode = yield* Config.String("REPORT_SOURCE").pipe(
    Config.withDefault("demo"),
  );
  if (mode === "demo") {
    const session = yield* local;
    return {
      mode,
      read: <A, E, R>(_headers: ProxyHeaders, query: Query<A, E, R>) =>
        query(session),
    };
  }
  if (mode !== "viewer" || !table)
    return yield* Effect.fail(
      new Error(
        "Viewer mode requires a table. Use REPORT_SOURCE=demo for fixtures.",
      ),
    );
  const lake = lakehouse({
    host: yield* Config.NonEmptyString("DATABRICKS_HOST"),
    warehouseId: yield* Config.NonEmptyString("DATABRICKS_WAREHOUSE_ID"),
  });
  const [catalog, schema, name] = table;
  const provider = Provider.table(Records, "warehouse", [schema, name]);
  const engine = Effect.map(DatabricksClient.DatabricksClient, (client) =>
    Databricks.make(client, { catalogs: { warehouse: catalog } }),
  );
  return {
    mode,
    read: <A, E, R>(headers: ProxyHeaders, query: Query<A, E, R>) =>
      engine.pipe(
        Effect.flatMap((compute) => query({ run: compute.run, provider })),
        Effect.provide(lake.asUser(headers)),
      ),
  };
});
