import { Config, Context, Effect, Layer, Schema } from "effect";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import {
  lakehouse,
  makeAdmission,
  makeQueryCache,
  type ProxyHeaders,
  Workspace,
  workspace,
} from "@effective-analytics/lakehouse";
import {
  Compute,
  duckdbCapabilities,
  Provider,
  Q,
} from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { refreshHeader } from "./report.js";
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

type ReportQuery<I, A, E, R> = (
  session: Effect.Success<typeof local>,
  input: I,
) => Effect.Effect<A, E, R>;

const decodeWarehouse = Schema.decodeUnknownEffect(
  Schema.Struct({ state: Schema.Literals(["STARTING", "RUNNING", "STOPPED"]) }),
);

// Each warehouse execution plans in the calling viewer’s workspace.
export const makeWarehouse = Effect.fn(function* (
  source: NonNullable<typeof table>,
  cacheScope?: string,
) {
  const warehouseId = yield* Config.schema(
    Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
    "DATABRICKS_WAREHOUSE_ID",
  );
  const host = yield* Config.NonEmptyString("DATABRICKS_HOST");
  const lake = lakehouse({
    host,
    ...(cacheScope && { cacheScope }),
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
  return { lake, state, run, host };
});

type ReportCodecs<I, A> = {
  readonly name: string;
  readonly input: Schema.Codec<I, unknown>;
  readonly success: Schema.Codec<A, unknown>;
};

const sharedCache = Effect.fn(function* (host: string) {
  const { Lakebase, makeLakebaseQueryCache } = yield* Effect.promise(
    () => import("@effective-analytics/lakehouse/lakebase"),
  );
  const clientId = yield* Config.NonEmptyString("DATABRICKS_CLIENT_ID");
  const clientSecret = yield* Config.Redacted("DATABRICKS_CLIENT_SECRET");
  const pool = Lakebase.layer({
    endpoint: yield* Config.NonEmptyString("LAKEBASE_ENDPOINT"),
    username: yield* Config.NonEmptyString("PGUSER").pipe(
      Config.withDefault(clientId),
    ),
    database: yield* Config.NonEmptyString("PGDATABASE").pipe(
      Config.withDefault("databricks_postgres"),
    ),
  }).pipe(
    Layer.provide(
      workspace(host).asApp({ clientId, clientSecret, scope: "all-apis" }),
    ),
  );
  const context = yield* Layer.build(pool);
  return {
    makeLakebaseQueryCache,
    provide: Effect.provideService(Lakebase, Context.get(context, Lakebase)),
    secret: yield* Config.Redacted("REPORT_CACHE_SECRET"),
  };
});

export const makeReader = Effect.gen(function* () {
  const mode = yield* Config.String("REPORT_SOURCE").pipe(
    Config.withDefault("demo"),
  );
  if (mode === "demo") {
    const session = yield* local;
    return {
      mode,
      startup: (_headers: ProxyHeaders) => Effect.succeed("done" as const),
      prepare: <I, A, E, R>(
        query: ReportQuery<I, A, E, R>,
        _report: ReportCodecs<I, A>,
      ) =>
        Effect.succeed((_headers: ProxyHeaders, input: I) =>
          query(session, input),
        ),
    };
  }
  if (mode !== "viewer" || !table)
    return yield* Effect.fail(
      new Error(
        "Viewer mode requires a table. Use REPORT_SOURCE=demo for fixtures.",
      ),
    );
  const ttlSeconds = yield* Config.schema(
    Schema.Natural,
    "REPORT_CACHE_TTL_SECONDS",
  ).pipe(Config.withDefault(0));
  const backend = yield* Config.schema(
    Schema.Literals(["memory", "lakebase"]),
    "REPORT_CACHE_BACKEND",
  ).pipe(Config.withDefault("memory"));
  const scope =
    backend === "lakebase" && ttlSeconds > 0
      ? yield* Config.NonEmptyString("REPORT_CACHE_NAMESPACE")
      : undefined;
  const { lake, run, state, host } = yield* makeWarehouse(table, scope);
  const shared = scope ? yield* sharedCache(host) : undefined;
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
    prepare: <I, A, E, R>(
      query: ReportQuery<I, A, E, R>,
      report: ReportCodecs<I, A>,
    ) =>
      Effect.gen(function* () {
        const lookup = (input: I) => run((session) => query(session, input));
        const options = {
          capacity: 64,
          timeToLive: `${ttlSeconds} seconds` as const,
        };
        const cache = shared
          ? yield* shared
              .makeLakebaseQueryCache(lookup, {
                ...options,
                namespace: JSON.stringify([scope, table, report.name]),
                secret: shared.secret,
                input: report.input,
                success: report.success,
              })
              .pipe(shared.provide)
          : yield* makeQueryCache(lookup, options);
        return (headers: ProxyHeaders, input: I) =>
          cache
            .get(input, { refresh: headers[refreshHeader] === "1" })
            .pipe(Effect.provide(lake.asUser(headers)));
      }),
  };
});
