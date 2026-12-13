import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { Q, Scalar, Spark } from "@effective-analytics/query";
import { metricView } from "@effective-analytics/query/metric-view";
import * as Databricks from "@effective-analytics/query/databricks";
import { Config, Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiClient,
  HttpApiGroup,
} from "effect/http-api";
import { report } from "@effective-analytics/query/http";
import { handler } from "@effective-analytics/query/http/server";
import { Submission } from "./metric-warehouse.js";
import { centimetres } from "./report-contracts.js";

const region = Scalar.make(
  "text",
  Schema.Literals(["W", "E", "N"]).transform(["West", "East", "North"]),
);
const dimensions = { region, cm: centimetres };
const ranked = metricView({
  dimensions,
  measures: { units: Scalar.int8, samples: Scalar.int8 },
}).select({
  dimensions: ["region", "cm"],
  measures: ["units", "samples"],
  filters: {
    regions: { field: "region", op: "in" },
    minimum: { field: "cm", op: "gte" },
    exact: { field: "cm", op: "eq" },
  },
});

const lookup = Q.values(dimensions, [
  { region: "West", cm: 125 },
  { region: "East", cm: 150 },
]).pipe(Q.where((row) => Q.eq(row.cm, Q.param("cm", centimetres))));
const byLength = report("byLength", lookup);
const ranking = report("ranked", ranked);
const api = HttpApi.make("live").add(
  HttpApiGroup.make("reports")
    .add(ranking.endpoint, byLength.endpoint)
    .prefix("/api"),
);

const verify = Effect.gen(function* () {
  const { reports } = yield* HttpApiClient.make(api);
  const filters = { regions: ["East", "West"], minimum: 125 } as const;
  const orderBy = { field: "units", direction: "desc" } as const;
  const control = yield* reports.ranked({ payload: { orderBy, limit: 3 } });
  console.log("Unfiltered", control);
  assert.deepEqual(control, [
    { region: "West", cm: 125, units: 9007199254740993n, samples: 2n },
    { region: "East", cm: 100, units: 999n, samples: 1n },
    { region: "North", cm: 250, units: 999n, samples: 1n },
  ]);
  const top = yield* reports.ranked({
    payload: { filters, orderBy, limit: 2 },
  });
  console.log("Top two", top);
  assert.deepEqual(top, [
    { region: "West", cm: 125, units: 9007199254740993n, samples: 2n },
    { region: "East", cm: 150, units: 65n, samples: 1n },
  ]);
  const bottom = yield* reports.ranked({
    payload: {
      filters,
      orderBy: { field: "units", direction: "asc" },
      limit: 2,
    },
  });
  console.log("Lowest two", bottom);
  assert.deepEqual(bottom, [
    { region: "East", cm: 200, units: 45n, samples: 1n },
    { region: "West", cm: 200, units: 45n, samples: 1n },
  ]);
  const [winner] = top;
  assert.ok(winner);
  const exact = yield* reports.ranked({
    payload: {
      filters: { regions: [winner.region], exact: winner.cm },
      orderBy,
      limit: 1,
    },
  });
  console.log("Reused client values", exact);
  assert.deepEqual(exact, [winner]);
  const rows = yield* reports.byLength({ payload: { cm: winner.cm } });
  console.log("Prepared Query", rows);
  assert.deepEqual(rows, [{ region: "West", cm: 125 }]);
});

const run = Effect.gen(function* () {
  const sql = yield* DatabricksClient.DatabricksClient;
  const catalog = yield* Config.String("DATABRICKS_CATALOG");
  const schema = yield* Config.String("DATABRICKS_SCHEMA");
  const from = [
    catalog,
    schema,
    "ea_live_" + randomUUID().replaceAll("-", ""),
  ] as const;
  assert.ok(
    from.every((part) => Spark.isIdentifier(part) && !part.includes(".")),
  );
  const name = from.join(".");
  console.log("Ephemeral metric view", name);
  const view = sql(name);
  yield* Effect.acquireRelease(
    sql`CREATE VIEW ${view} WITH METRICS LANGUAGE YAML AS $$
version: 1.1
source: |
  SELECT code, CAST(distance AS DOUBLE) AS metres, CAST(quantity AS BIGINT) AS qty
  FROM VALUES
    ('W', 1.25, 9007199254740992), ('W', 1.25, 1),
    ('E', 1.50, 65), ('W', 2.00, 45), ('E', 2.00, 45),
    ('N', 2.50, 999), ('E', 1.00, 999)
  AS source_rows(code, distance, quantity)
dimensions:
  - name: Area
    expr: code
  - name: Distance Metres
    expr: metres
measures:
  - name: Total Units
    expr: SUM(qty)
  - name: Sample Count
    expr: COUNT(*)
$$`,
    () =>
      sql`DROP VIEW ${view}`.pipe(
        Effect.tap(() => Effect.log("Dropped " + name)),
        Effect.orDie,
      ),
  );
  const reads = yield* Databricks.make(sql, { catalogs: {} }).prepare({
    lookup,
  });
  const handlers = HttpApiBuilder.group(api, "reports", (group) =>
    group.handleAll({
      ranked: handler(
        ranking,
        Databricks.metric(ranked, {
          from,
          columns: {
            region: "Area",
            cm: "Distance Metres",
            units: "Total Units",
            samples: "Sample Count",
          },
        }),
      ),
      byLength: handler(byLength, reads.lookup),
    }),
  );
  const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers));
  const server = HttpRouter.serve(routes).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
  );
  yield* verify.pipe(
    Effect.provide(server),
    Effect.provideService(FetchHttpClient.Fetch, traceClient),
  );
});

// Only log the synthetic request and result bodies. Never print HTTP headers.
const traceClient: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  assert.equal(url.hostname, "127.0.0.1");
  console.log(request.method, url.pathname, await request.clone().text());
  const response = await fetch(request);
  console.log("HTTP", response.status, await response.clone().text());
  return response;
};

const handle = Schema.Struct({ statement_id: Schema.String });
const traceWarehouse: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const submit =
    request.method === "POST" &&
    new URL(request.url).pathname.endsWith("/sql/statements");
  if (submit) {
    const { statement, parameters } = Schema.decodeUnknownSync(Submission)(
      await request.clone().json(),
    );
    if (statement.startsWith("SELECT")) console.log(statement, parameters);
  }
  const response = await fetch(request);
  if (submit && response.ok) {
    const body: unknown = await response.clone().json();
    if (Schema.is(handle)(body)) console.log("Statement", body.statement_id);
  }
  return response;
};

const warehouse = DatabricksClient.layerConfig({
  host: Config.String("DATABRICKS_HOST"),
  warehouseId: Config.String("DATABRICKS_WAREHOUSE_ID"),
  accessToken: Config.Redacted("DATABRICKS_TOKEN").pipe(
    Config.map(Effect.succeed),
  ),
  fetch: Config.succeed(traceWarehouse),
});

await Effect.runPromise(run.pipe(Effect.scoped, Effect.provide(warehouse)));
