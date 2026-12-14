import { Clock, Config, Effect, Exit, Schema } from "effect";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import {
  lakehouse,
  makeAdmission,
  type ProxyHeaders,
  Workspace,
} from "@effective-analytics/lakehouse";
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
  const lake = lakehouse({
    host: yield* Config.NonEmptyString("DATABRICKS_HOST"),
    warehouseId,
  });
  const admission = makeAdmission({
    service: "warehouse",
    concurrency: yield* Config.schema(
      Schema.Int.check(Schema.isGreaterThan(0)),
      "WAREHOUSE_MAX_CONCURRENCY",
    ).pipe(Config.withDefault(4)),
    timeout: "90 seconds",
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
  return { lake, state, run };
});

export function observeRead<A, E, R>(
  read: Effect.Effect<A, E, R>,
  context: { report: string; requestId: string },
) {
  return Effect.gen(function* () {
    const start = yield* Clock.currentTimeNanos;
    const statementIds: string[] = [];
    return yield* read.pipe(
      Effect.provideService(DatabricksClient.StatementObserver, (id) =>
        statementIds.push(id),
      ),
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          const elapsed = (yield* Clock.currentTimeNanos) - start;
          yield* Effect.logInfo("Warehouse report", {
            ...context,
            outcome: Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag,
            durationMs: Number(elapsed / 1_000_000n),
            statementCount: statementIds.length,
            statementIds,
          });
        }),
      ),
    );
  }).pipe(Effect.withSpan("warehouse.report", { attributes: context }));
}

export const makeReader = Effect.gen(function* () {
  const mode = yield* Config.String("REPORT_SOURCE").pipe(
    Config.withDefault("demo"),
  );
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
  const { lake, run, state } = yield* makeWarehouse(table);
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
        Effect.provide(lake.asUser(headers)),
      ),
    read: <A, E, R>(headers: ProxyHeaders, query: Query<A, E, R>) =>
      run(query).pipe(Effect.provide(lake.asUser(headers))),
  };
});
