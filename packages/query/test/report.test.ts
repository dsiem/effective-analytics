import { DatabricksClient } from "@effective-analytics/databricks-sql";
import { clientCredentials } from "@effective-analytics/databricks-workspace/oauth";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Effect, Layer, Schema, Redacted } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder, HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql/SqlClient";
import { report } from "@effective-analytics/query/http";
import { metric } from "@effective-analytics/query/databricks";
import { Read } from "@effective-analytics/query";
import { handler } from "@effective-analytics/query/http/server";
import {
  api,
  items,
  item,
  leaders,
  sales,
  total,
  distances,
  distance,
  encodedDistance,
  lengths,
  daily,
  dailyReport,
  leaderReport,
  totalReport,
  distanceReport,
  ReportMiddleware,
} from "./report-contracts.js";
import { warehouse } from "./metric-warehouse.js";

const from = ["main", "store", "sales"] as const;
const readDistance = Read.sql(
  lengths,
  (sql, { id }) => sql`SELECT metres AS cm FROM lengths WHERE id = ${id}`,
);
const routes = HttpApiBuilder.group(api, "analytics", (handlers) =>
  handlers.handleAll({
    distance: handler(distance, readDistance),
    encodedDistance: handler(encodedDistance, readDistance),
    items: handler(
      items,
      Read.sql(
        item,
        (sql, { id }) => sql`SELECT label FROM items WHERE id = ${id}`,
      ),
      {
        classifyError: (error) =>
          DatabricksClient.isStatementDenied(error) ? 403 : undefined,
      },
    ),
    leaders: handler(
      leaderReport,
      metric(leaders, {
        from,
        columns: { revenue: "Net Revenue", region: "Area", day: "Event Date" },
      }),
    ),
    distances: handler(
      distanceReport,
      metric(distances, {
        from,
        columns: { cm: "metres" },
      }),
    ),
    daily: handler(dailyReport, metric(daily, { from })),
    total: handler(
      totalReport,
      metric(total, { from, columns: { orders: "Order`Count" } }),
    ),
  }),
);

const app = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(api).pipe(
    Layer.provide(routes),
    Layer.provide(Layer.succeed(ReportMiddleware, (effect) => effect)),
    Layer.provideMerge(HttpServer.layerServices),
  ),
  { disableLogger: true },
);
test.after(app.dispose);

function fixture(...args: Parameters<typeof warehouse>) {
  const { calls, sql } = warehouse(...args);
  const fetch: typeof globalThis.fetch = (input, init) =>
    app.handler(new Request(input, init), Context.make(SqlClient, sql));
  const client = Effect.runSync(
    HttpApiClient.make(api, { baseUrl: "http://localhost" }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
  const post = (name: string, payload: unknown) =>
    fetch("http://localhost/api/" + name, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  return { calls, post, client: client.analytics };
}

test("the same endpoint uses each request's SQL service and drops undeclared fields", async () => {
  const alice = fixture([{ label: "pen", secret: "hidden" }]);
  const bob = fixture([{ label: "paper" }]);
  const rows = await Promise.all(
    [alice, bob].map(({ client }) =>
      Effect.runPromise(client.items({ payload: { id: 8 } })),
    ),
  );
  assert.deepEqual(rows, [[{ label: "pen" }], [{ label: "paper" }]]);
  for (const { calls } of [alice, bob])
    assert.deepEqual(calls, [
      {
        statement: "SELECT label FROM items WHERE id = :p1",
        parameters: [{ name: "p1", type: "BIGINT", value: "8" }],
      },
    ]);
});

test("metric filters bind values while ranking uses selected aliases and stable ties", async () => {
  const { calls, client } = fixture([
    { region: "null", revenue: "31.50" },
    { region: null, revenue: null },
  ]);
  const west = "West' OR TRUE --";
  const result = await Effect.runPromise(
    client.leaders({
      payload: {
        filters: { from: "2026-01-01", channel: 2, regions: [west, null] },
        orderBy: { field: "revenue", direction: "desc" },
        limit: 10,
      },
    }),
  );
  assert.deepEqual(result, [
    { region: "null", revenue: 31.5 },
    { region: null, revenue: null },
  ]);
  assert.deepEqual(calls, [
    {
      statement:
        "SELECT `Area` AS `region`,MEASURE(`Net Revenue`) AS `revenue` FROM `main`.`store`.`sales` WHERE (`Event Date` >= CAST(:p1 AS DATE) AND `channel` = CAST(:p2 AS INT) AND (`Area` IN (CAST(:p3 AS STRING)) OR `Area` IS NULL)) GROUP BY `Area` ORDER BY `revenue` DESC NULLS LAST,`region` ASC NULLS LAST LIMIT CAST(:p4 AS INT)",
      parameters: [
        { name: "p1", type: "STRING", value: "2026-01-01" },
        { name: "p2", type: "BIGINT", value: "2" },
        { name: "p3", type: "STRING", value: west },
        { name: "p4", type: "BIGINT", value: "10" },
      ],
    },
  ]);
});

test("a null-only list matches missing dimensions without binding a null parameter", async () => {
  const { calls, client } = fixture([{ region: null, revenue: "12" }]);
  const rows = await Effect.runPromise(
    client.leaders({
      payload: { filters: { regions: [null] } },
    }),
  );
  assert.deepEqual(rows, [{ region: null, revenue: 12 }]);
  assert.match(
    calls[0]!.statement,
    /WHERE .*`Area` IS NULL.*GROUP BY `Area` ORDER BY `region` ASC/,
  );
  assert.deepEqual(calls[0]!.parameters, [
    { name: "p1", type: "BIGINT", value: "100" },
  ]);
});

test("a grand total quotes identifiers and preserves 64-bit counts", async () => {
  const { calls, client } = fixture([{ orders: "9007199254740993" }]);
  assert.deepEqual(await Effect.runPromise(client.total({ payload: {} })), [
    { orders: 9007199254740993n },
  ]);
  assert.deepEqual(calls, [
    {
      statement:
        "SELECT MEASURE(`Order``Count`) AS `orders` FROM `main`.`store`.`sales` LIMIT CAST(:p1 AS INT)",
      parameters: [{ name: "p1", type: "BIGINT", value: "100" }],
    },
  ]);
});

test("invalid inputs do not reach the warehouse", async () => {
  const { post, calls } = fixture([]);
  for (const payload of [{ id: "8" }, { id: 8, table: "private" }]) {
    assert.equal((await post("items", payload)).status, 400);
  }
  assert.equal((await post("total", { filters: { channel: 2 } })).status, 400);
  for (const payload of [
    { filters: { after: null } },
    { measures: ["orders"] },
    { filters: { bogus: 3 } },
    { filters: { channel: "2" } },
    { filters: { channel: 1.5 } },
    { filters: { channel: 1e20 } },
    { filters: { from: "2026-02-31" } },
    { filters: { regions: [] } },
    { filters: { regions: Array(101).fill("a") } },
    { orderBy: { field: "day", direction: "desc" } },
    { orderBy: { field: "region", direction: "unknown" } },
    { limit: 0 },
    { limit: 1001 },
    { limit: 2.5 },
  ])
    assert.equal(
      (await post("leaders", payload)).status,
      400,
      JSON.stringify(payload),
    );
  assert.deepEqual(calls, []);
});

test("schema mismatches and upstream failures do not expose SQL or row details", async () => {
  const { client } = fixture([{ orders: "private" }]);
  const error = await Effect.runPromise(
    Effect.flip(client.total({ payload: {} })),
  );
  assert.deepEqual(error, { _tag: "QueryFailed" });
  for (const status of [403, 500]) {
    const { post } = fixture([], status);
    const response = await post("items", { id: 42 });
    assert.equal(response.status, status === 403 ? 403 : 502);
    assert.deepEqual(await response.json(), {
      _tag: status === 403 ? "Forbidden" : "QueryFailed",
    });
  }
});

test("reject ambiguous metric projections and invalid physical names at declaration time", () => {
  assert.throws(
    () =>
      sales.select({
        dimensions: ["region", "region"],
        measures: ["orders"],
        filters: {},
      }),
    TypeError,
  );
  assert.throws(
    () => metric(leaders, { from: ["main", "store", "other.sales"] }),
    TypeError,
  );
});

test("empty structs cannot publish undeclared driver columns", () => {
  assert.throws(
    () => report("all", { input: Schema.String, row: Schema.Struct({}) }),
    /at least one declared row column/,
  );
});

test("projection, filter rules and physical names are fixed at declaration and binding", async () => {
  const dimensions: ["region"] = ["region"];
  const measures: ["revenue"] = ["revenue"];
  const filters = { from: { field: "day", op: "gte" } } as const;
  const report = sales.select({ dimensions, measures, filters });
  const table: [string, string, string] = ["main", "store", "sales"];
  const columns = { day: "Event Date" };
  const read = metric(report, { from: table, columns });
  const append = (keys: string[], key: string) => keys.push(key);
  append(dimensions, "day");
  append(measures, "orders");
  Object.assign(filters.from, { field: "region", op: "eq" });
  table[2] = "changed";
  columns.day = "other";
  const { sql, calls } = warehouse([{ region: "West", revenue: "23" }]);
  const rows = await Effect.runPromise(
    read
      .all({ filters: { from: "2026-01-01" } })
      .pipe(Effect.provideService(SqlClient, sql)),
  );
  assert.deepEqual(rows, [{ region: "West", revenue: 23 }]);
  assert.equal(
    calls[0]?.statement,
    "SELECT `region` AS `region`,MEASURE(`revenue`) AS `revenue` FROM `main`.`store`.`sales` WHERE `Event Date` >= CAST(:p1 AS DATE) GROUP BY `region` ORDER BY `region` ASC NULLS LAST LIMIT CAST(:p2 AS INT)",
  );
  assert.equal(calls[0]?.parameters[0]?.value, "2026-01-01");
});

test("a composed endpoint binds decoded values in storage units for every operator", async () => {
  const { calls, client } = fixture([{ cm: "1", count: "2" }]);
  const [row] = await Effect.runPromise(client.distances({ payload: {} }));
  assert.equal(row?.cm, 100);
  await Effect.runPromise(
    client.distances({
      payload: {
        filters: {
          exact: row.cm,
          min: 50,
          lengths: [100, null, 200],
          id: 9223372036854775807n,
        },
      },
    }),
  );
  assert.match(calls[1]!.statement, /CAST\(:p5 AS BIGINT\)/);
  assert.deepEqual(calls[1]?.parameters, [
    { name: "p1", type: "BIGINT", value: "1" },
    { name: "p2", type: "DOUBLE", value: "0.5" },
    { name: "p3", type: "BIGINT", value: "1" },
    { name: "p4", type: "BIGINT", value: "2" },
    { name: "p5", type: "STRING", value: "9223372036854775807" },
    { name: "p6", type: "BIGINT", value: "100" },
  ]);
});

test("out-of-range parameters fail with 400 before warehouse submission", async () => {
  const { calls, post } = fixture([]);
  for (const filters of [
    { price: "1.0000000000000000001" },
    { price: "1e21" },
    { id: "9223372036854775808" },
    { id: "-9223372036854775809" },
  ]) {
    const response = await post("custom/distances", { filters });
    assert.equal(response.status, 400);
  }
  assert.deepEqual(calls, []);
});

test("large doubles reach Spark as typed casts without unsafe integer binding", async () => {
  const { calls, client } = fixture([]);
  await Effect.runPromise(
    client.distances({ payload: { filters: { lengths: [1e20] } } }),
  );
  assert.match(calls[0]!.statement, /IN \(CAST\(:p1 AS DOUBLE\)\)/);
  assert.deepEqual(calls[0]?.parameters[0], {
    name: "p1",
    type: "STRING",
    value: "1000000000000000000",
  });
});

test("Spark identifiers reject substitution and malformed names before binding", () => {
  for (const name of ["${user}", "one\0two", "\ud800"]) {
    assert.throws(
      () => metric(leaders, { from, columns: { day: name } }),
      TypeError,
    );
  }
});

test("OAuth authorization failures happen before SQL and do not imply a viewer denial", async () => {
  const token = clientCredentials({
    host: "https://workspace.example",
    clientId: "test",
    clientSecret: Redacted.make("test-secret"),
    fetch: async () => new Response("private token error", { status: 403 }),
  });
  const { post, calls } = fixture([], 200, token);
  const response = await post("items", { id: 42 });
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { _tag: "QueryFailed" });
  assert.deepEqual(calls, []);
});

test("custom SQL returns domain units in raw JSON and through the generated client", async () => {
  const { post, client } = fixture([{ cm: "1" }]);
  const response = await post("distance", { id: 1 });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{ cm: 100 }]);
  assert.deepEqual(
    await Effect.runPromise(client.distance({ payload: { id: 1 } })),
    [{ cm: 100 }],
  );
});

test("an explicit HTTP encoding can opt into the row codec", async () => {
  const { post, client } = fixture([{ cm: "1" }]);
  const response = await post("encodedDistance", { id: 1 });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{ cm: "1" }]);
  assert.deepEqual(
    await Effect.runPromise(client.encodedDistance({ payload: { id: 1 } })),
    [{ cm: 100 }],
  );
});

test("a warehouse denial needs an explicit policy to be a public 403", async () => {
  const { post } = fixture([], 403);
  const response = await post("total", {});
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { _tag: "QueryFailed" });
});

test("a report cannot bind a metric that omits an optional nested filter", () => {
  const older = sales.select({
    dimensions: ["region"],
    measures: ["revenue"],
    filters: { channel: { field: "channel", op: "eq" } },
  });
  const oldRead = metric(older, { from });
  // @ts-expect-error the public report also accepts from, after and regions
  assert.throws(() => handler(leaderReport, oldRead), /same declaration/);
});

test("identically typed filters with different semantics require explicit adaptation", () => {
  const range = (op: "gte" | "lte") =>
    sales.select({
      dimensions: ["region"],
      measures: ["revenue"],
      filters: { day: { field: "day", op } },
    });
  const since = report("since", range("gte"));
  const until = metric(range("lte"), { from });
  assert.throws(() => handler(since, until), /same declaration/);
});

test("required day and row budget apply before SQL and combine two measures in one scan request", async () => {
  const { calls, post, client } = fixture([
    { region: "West", orders: "3", revenue: "12.5" },
  ]);
  const day = "2026-01-01";
  for (const payload of [
    {},
    { filters: {} },
    { filters: { regions: ["West"] } },
    { filters: { day }, limit: 21 },
  ]) {
    assert.equal((await post("daily", payload)).status, 400);
  }
  assert.equal(calls.length, 0);
  const rows = await Effect.runPromise(
    client.daily({
      payload: { filters: { day, regions: ["West", "West", null, null] } },
    }),
  );
  assert.deepEqual(rows, [{ region: "West", orders: 3n, revenue: 12.5 }]);
  assert.equal(calls.length, 1);
  assert.match(
    calls[0]!.statement,
    /MEASURE.*MEASURE.*WHERE .*day.*IN .*IS NULL.*GROUP BY.*LIMIT/,
  );
  assert.deepEqual(
    calls[0]!.parameters.map((p) => p.value),
    [day, "West", "20"],
  );
});
