import { Config, Effect, Schema } from "effect";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { warehouseSession } from "@effective-analytics/databricks-sql/warehouse";
import {
  makeAdmission,
  OperationTimeout,
  type ProxyHeaders,
  Workspace,
} from "@effective-analytics/databricks-workspace";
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

const decodeWarehouse = Schema.decodeUnknownEffect(
  Schema.Struct({ state: Schema.Literals(["STARTING", "RUNNING", "STOPPED"]) }),
);

// Only the admission gate is shared. Every execution gets its own identity and plan.
export const makeWarehouse = Effect.fn(function* (
  source: NonNullable<typeof table>,
) {
  const warehouseId = yield* Config.schema(
    Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
    "DATABRICKS_WAREHOUSE_ID",
  );
  const session = warehouseSession({
    host: yield* Config.NonEmptyString("DATABRICKS_HOST"),
    warehouseId,
  });
  const admission = makeAdmission({
    concurrency: yield* Config.schema(
      Schema.Int.check(Schema.isGreaterThan(0)),
      "WAREHOUSE_MAX_CONCURRENCY",
    ).pipe(Config.withDefault(4)),
    timeout: "90 seconds",
    onTimeout: () =>
      new OperationTimeout({
        service: "warehouse",
        message:
          "Warehouse query timed out while waiting or running. Try again.",
      }),
  });
  const state = Workspace.use((workspace) =>
    workspace.request("/api/2.0/sql/warehouses/" + warehouseId),
  ).pipe(
    Effect.flatMap(decodeWarehouse),
    Effect.map(({ state }) => state),
    Effect.timeout("3 seconds"),
    Effect.orElseSucceed(() => "UNKNOWN" as const),
  );
  const [catalog, schema, name] = source;
  const provider = Provider.table(Records, "warehouse", [schema, name]);
  const run = <A, E, R>(query: Query<A, E, R>) =>
    DatabricksClient.DatabricksClient.use((client) => {
      const compute = Databricks.make(client, {
        catalogs: { warehouse: catalog },
      });
      return query({ run: compute.run, provider });
    }).pipe(admission.effect);
  return { session, state, run };
});

export const reportSource = Config.String("REPORT_SOURCE").pipe(
  Config.withDefault("demo"),
);

export const makeReader = Effect.gen(function* () {
  const mode = yield* reportSource;
  if (mode === "demo") {
    const session = yield* local;
    return {
      mode,
      startup: (_headers: ProxyHeaders) => Effect.succeed("done" as const),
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
  const { session, run, state } = yield* makeWarehouse(table);
  return {
    mode,
    startup: (headers: ProxyHeaders) =>
      state.pipe(
        Effect.map((state) => {
          switch (state) {
            case "STOPPED":
              return "waiting";
            case "STARTING":
              return "starting";
            case "RUNNING":
            case "UNKNOWN":
              return "done";
          }
        }),
        Effect.provide(session.asUser(headers)),
      ),
    read: <A, E, R>(headers: ProxyHeaders, query: Query<A, E, R>) =>
      run(query).pipe(Effect.provide(session.asUser(headers))),
  };
});
