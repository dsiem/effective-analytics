import {
  Compute,
  Provider,
  Q,
  Scalar,
  postgresCapabilities,
} from "@dsiem/query";
import { Context, Effect, Layer } from "effect";
import * as SqlClient from "effect/sql/SqlClient";
import { makePGliteDatabase } from "../../packages/query/support/pglite.js";
import type { telemetry } from "./domain";

export interface TelemetryRequest {
  id: number;
  revision: number;
  events: ReturnType<typeof telemetry>;
  scope: {
    start: number;
    end: number;
    device: string;
    version: string;
    signal: string;
    search: string;
  };
}

const Events = Q.relation(
  "Events",
  {
    idx: Scalar.int4,
    at: Scalar.int8,
    deployment: Scalar.int4,
    signal: Scalar.text,
    searchable: Scalar.text,
  },
  [["idx"]],
);
const Deployments = Q.relation(
  "Deployments",
  {
    deployment: Scalar.int4,
    device: Scalar.text,
    version: Scalar.text,
  },
  [["deployment"]],
);

const events = Q.table(
  Q.source("fleet", ["public", "events"], Events.fields, [["idx"]]),
);
const deployments = Q.table(
  Q.source("fleet", ["public", "deployments"], Deployments.fields, [
    ["deployment"],
  ]),
);
const wildcard = Q.param("any", Scalar.text);
const signal = Q.param("signal", Scalar.text);
const device = Q.param("device", Scalar.text);
const version = Q.param("version", Scalar.text);
const sources = Provider.merge(
  Provider.bind(
    Events,
    Q.where(events, (e) =>
      Q.and(
        Q.between(
          e.at,
          Q.param("start", Scalar.int8),
          Q.param("end", Scalar.int8),
        ),
        Q.or(Q.eq(signal, wildcard), Q.eq(e.signal, signal)),
        Q.like(e.searchable, Q.param("pattern", Scalar.text)),
      ),
    ),
  ),
  Provider.bind(
    Deployments,
    Q.where(deployments, (d) =>
      Q.and(
        Q.or(Q.eq(device, wildcard), Q.eq(d.device, device)),
        Q.or(Q.eq(version, wildcard), Q.eq(d.version, version)),
      ),
    ),
  ),
);

const observations = Q.innerJoin(
  Q.from(Events),
  Q.from(Deployments),
  (e, d) => Q.eq(e.deployment, d.deployment),
  (e, d) => ({ idx: e.idx, at: e.at, device: d.device, version: d.version }),
);
const timeline = observations.pipe(
  Q.orderBy((e) => [Q.desc(e.at), Q.desc(e.idx)]),
  Q.select((e) => ({ idx: e.idx })),
  Q.provide(sources),
);
const counts = (field: "device" | "version") =>
  observations.pipe(
    Q.groupCount((e) => ({ name: e[field] }), "count"),
    Q.orderBy((g) => [Q.desc(g.count), Q.asc(g.name)]),
    Q.provide(sources),
  );

class TelemetryCompute extends Context.Service<
  TelemetryCompute,
  Compute.Compute<"telemetry">
>()("incidents/TelemetryCompute") {}
const database = Layer.effect(
  SqlClient.SqlClient,
  Effect.gen(function* () {
    const { sql } = yield* makePGliteDatabase();
    yield* sql.unsafe(
      "CREATE TABLE deployments (deployment int PRIMARY KEY, device text NOT NULL, version text NOT NULL)",
    );
    yield* sql.unsafe(
      "CREATE TABLE events (idx int PRIMARY KEY, at bigint NOT NULL, deployment int NOT NULL REFERENCES deployments, signal text NOT NULL, searchable text NOT NULL)",
    );
    return sql;
  }),
);
export const TelemetryLive = Compute.layer(TelemetryCompute, {
  database: "postgres",
  target: {
    id: "telemetry",
    access: "read-only",
    capabilities: postgresCapabilities,
    domains: [{ domain: "fleet", database: "postgres" }],
  },
}).pipe(Layer.provideMerge(database));

function snapshot(samples: TelemetryRequest["events"]) {
  const inventory = new Map<
    string,
    { deployment: number; device: string; version: string }
  >();
  const rows = samples.map(({ at, observation }, idx) => {
    const { device, version, signal } = observation;
    const key = JSON.stringify([device, version]);
    let entry = inventory.get(key);
    if (!entry) {
      entry = { deployment: inventory.size, device, version };
      inventory.set(key, entry);
    }
    return {
      idx,
      at,
      deployment: entry.deployment,
      signal: signal.kind === "log" ? "Log" : signal.metric,
      searchable: (signal.kind === "log"
        ? signal.line
        : signal.metric
      ).toLowerCase(),
    };
  });
  return { inventory: [...inventory.values()], rows };
}

function explain(
  name: string,
  plan: Compute.Plan<Q.Query, "telemetry">,
  output: string,
  revision: number,
  input: Q.Input<typeof timeline>,
) {
  const p = plan.explanation;
  const values = new Map(Object.entries(input));
  return {
    name,
    sql: plan.sql,
    details: [
      `Workspace revision ${revision} · ${p.target} · ${p.dialect} · ${p.access}`,
      `Relations  ${p.bindings.map((b) => b.relation).join(", ")}`,
      `Sources  ${p.sources.map((s) => s.domain + "/" + s.table.join(".")).join(", ")}`,
      `Operations  ${[...new Set(p.features.map((f) => f.capability))].join(", ")}`,
      // All placeholders in these reports are named parameters, in planner order.
      ...p.parameters.map(({ name, sqlType }, i) => {
        const value = values.get(name);
        return `$${i + 1}  ${name} (${sqlType}) = ${typeof value === "string" ? JSON.stringify(value) : value}`;
      }),
      `Returns  ${output} · ${p.cardinality} · ${p.ordering} order`,
    ].join("\n"),
  };
}

export const prepareInvestigation = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const compute = yield* TelemetryCompute;
  const eventPlan = yield* compute.plan(timeline);
  const devicePlan = yield* compute.plan(counts("device"));
  const versionPlan = yield* compute.plan(counts("version"));
  // The transaction leases PGlite’s single connection across the snapshot load and all three reads.
  return ({ revision, events, scope }: TelemetryRequest) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const { inventory, rows } = snapshot(events);
        const input = {
          start: BigInt(scope.start),
          end: BigInt(scope.end),
          any: "",
          device: scope.device,
          version: scope.version,
          signal: scope.signal,
          pattern:
            "%" + scope.search.toLowerCase().replace(/[\\%_]/g, "\\$&") + "%",
        };

        yield* sql.unsafe("TRUNCATE events, deployments");
        yield* sql.unsafe(
          "INSERT INTO deployments SELECT * FROM jsonb_populate_recordset(NULL::deployments, $1::jsonb)",
          [JSON.stringify(inventory)],
        );
        yield* sql.unsafe(
          "INSERT INTO events SELECT * FROM jsonb_populate_recordset(NULL::events, $1::jsonb)",
          [JSON.stringify(rows)],
        );
        const matches = yield* compute.execute(eventPlan, input);
        const devices = yield* compute.execute(devicePlan, input);
        const versions = yield* compute.execute(versionPlan, input);
        const group = ({ name, count }: { name: string; count: bigint }) => ({
          name,
          count: Number(count),
        });
        return {
          indices: matches.map((r) => r.idx),
          devices: devices.map(group),
          versions: versions.map(group),
          plans: [
            explain("Events", eventPlan, "idx int4", revision, input),
            explain(
              "By device",
              devicePlan,
              "name text, count int8",
              revision,
              input,
            ),
            explain(
              "By version",
              versionPlan,
              "name text, count int8",
              revision,
              input,
            ),
          ],
        };
      }),
    );
});

export type TelemetryResponse =
  | {
      id: number;
      result: Effect.Success<
        ReturnType<Effect.Success<typeof prepareInvestigation>>
      >;
    }
  | { id: number; error: string };
