import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder, HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql/SqlClient";
import { metric, statement } from "../src/server.js";
import { api, items, leaders, sales, total } from "./contracts.js";
import { warehouse } from "./warehouse.js";

const from = ["main", "store", "sales"] as const;
const routes = HttpApiBuilder.group(api, "analytics", (handlers) =>
  handlers.handleAll({
    items: statement(
      items,
      (sql, { id }) => sql`SELECT label FROM items WHERE id = ${id}`,
    ),
    leaders: metric(leaders, {
      from,
      columns: { revenue: "Net Revenue", region: "Area", day: "Event Date" },
    }),
    total: metric(total, { from, columns: { orders: "Order`Count" } }),
  }),
);

const app = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(api).pipe(
    Layer.provide(routes),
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
        "SELECT `Area` AS `region`,MEASURE(`Net Revenue`) AS `revenue` FROM `main`.`store`.`sales` WHERE (`Event Date` >= :p1 AND `channel` = :p2 AND (`Area` IN (:p3) OR `Area` IS NULL)) GROUP BY `Area` ORDER BY `revenue` DESC,`region` ASC LIMIT CAST(:p4 AS INT)",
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
      sales.select("oops", {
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
