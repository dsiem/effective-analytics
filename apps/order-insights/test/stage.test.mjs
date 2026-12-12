import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { demo, fixtures } from "../src/demo.ts";
import { bounds, defaults } from "../src/report.ts";
import { launch } from "./launch.mjs";

const day = fixtures.find((row) => row.o_orderdate)?.o_orderdate;
assert.ok(day);
const oneDay = { ...defaults, from: day, to: day };
const expectedTable = "samples.tpch.orders";
const table = expectedTable
  .split(".")
  .map((part) => "`" + part + "`")
  .join(".");

async function compareWithSpark(python, cwd, queries) {
  const output = execFileSync(python, [resolve("test/compare.py")], {
    cwd,
    input: JSON.stringify({ table, queries, fixtures }),
    encoding: "utf8",
    timeout: 60000,
    env: {
      ...process.env,
      SPARK_LOCAL_IP: "127.0.0.1",
      PYSPARK_PYTHON: python,
    },
  });
  const results = JSON.parse(output);
  const ranges = [defaults, oneDay];
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const run = yield* demo;
        for (const [index, filters] of ranges.entries()) {
          const expected = yield* run(filters);
          assert.deepEqual(
            new Set(
              results[index].map((row) => ({
                ...row,
                orders: BigInt(row.orders),
              })),
            ),
            new Set(expected.rows),
          );
        }
      }),
    ),
  );
}

function inline(rows) {
  return {
    statement_id: "s",
    status: { state: "SUCCEEDED" },
    manifest: {
      format: "JSON_ARRAY",
      total_chunk_count: 1,
      total_row_count: rows.length,
      schema: { columns: Object.keys(rows[0]).map((name) => ({ name })) },
    },
    result: {
      chunk_index: 0,
      row_count: rows.length,
      data_array: rows.map(Object.values),
    },
  };
}

test(
  "the standalone Databricks App shares reads and retries only on a new request",
  { timeout: 90000 },
  async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), "order-insights-"));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await cp("dist/app", cwd, { recursive: true });
    const yaml = await readFile(join(cwd, "app.yaml"), "utf8");
    const [node, ...args] = JSON.parse(
      yaml.split("\n")[0].slice("command: ".length),
    );
    assert.equal(node, "node");
    assert.match(yaml, /DATABRICKS_WAREHOUSE_ID\s+valueFrom: "warehouse"/);
    const missing = spawnSync(process.execPath, args, {
      cwd,
      env: {},
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(missing.status, 1);
    assert.match(missing.stdout + missing.stderr, /DATABRICKS_HOST/);

    const submissions = [];
    let tokenRequests = 0;
    let failureStatus = 0;
    let hold = false;
    const polling = Promise.withResolvers();
    const cancelled = Promise.withResolvers();
    const running = JSON.stringify({
      statement_id: "pending",
      status: { state: "RUNNING" },
    });
    const warehouse = createServer(async (req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/oidc/v1/token") {
        tokenRequests++;
        res.end(
          JSON.stringify({
            access_token: "app-token",
            token_type: "Bearer",
            expires_in: 3600,
          }),
        );
        return;
      }
      if (req.headers.authorization !== "Bearer app-token") {
        res.writeHead(401).end();
        return;
      }
      if (req.url === "/api/2.0/sql/statements/pending/cancel") {
        cancelled.resolve(req.method);
        res.end("{}");
        return;
      }
      if (req.method === "GET") {
        polling.resolve();
        res.end(running);
        return;
      }
      const parts = [];
      for await (const part of req) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString());
      submissions.push(body);
      if (hold) {
        res.end(running);
        return;
      }
      if (failureStatus) {
        res.writeHead(failureStatus).end("private failure");
        return;
      }
      const rows = body.statement.startsWith("DESCRIBE")
        ? [
            {
              json_metadata: JSON.stringify({
                columns: [
                  "o_orderdate",
                  "o_orderstatus",
                  "o_orderpriority",
                ].map((name) => ({
                  name,
                  nullable: true,
                  type:
                    name === "o_orderdate"
                      ? { name: "date" }
                      : { name: "string", collation: "UTF8_BINARY" },
                })),
              }),
            },
          ]
        : [
            { priority: "1-URGENT", status: "O", orders: "5" },
            { priority: "1-URGENT", status: "F", orders: "6" },
          ];
      res.end(JSON.stringify(inline(rows)));
    });
    warehouse.listen(0, "127.0.0.1");
    await once(warehouse, "listening");
    t.after(() => warehouse.close());
    const url = await launch(t, cwd, args, {
      DATABRICKS_HOST: "http://127.0.0.1:" + warehouse.address().port,
      DATABRICKS_WAREHOUSE_ID: "wh",
      DATABRICKS_APP_NAME: "order-insights",
      DATABRICKS_CLIENT_ID: "app",
      DATABRICKS_CLIENT_SECRET: "test-secret",
    });
    const get = (path) => fetch(url + path);
    assert.equal((await get("/healthz")).status, 200);
    assert.equal((await get("/?status=unknown")).status, 400);
    assert.equal((await get("/favicon.ico")).status, 404);
    assert.match(await (await get("/")).text(), /Apply filters to run/);
    for (const search of [
      "staus=O",
      `from=${bounds.min}&to=${bounds.max}`,
      "from=0001-01-01&to=9999-12-31",
    ])
      assert.equal((await get("/?" + search)).status, 400);
    assert.equal(tokenRequests, 0);
    assert.equal(submissions.length, 0);
    const [all, open] = await Promise.all([
      get("/?status=all"),
      get("/?status=O"),
    ]);
    assert.equal(all.headers.get("cache-control"), "no-store");
    const body = await all.text();
    assert.ok(body.includes("Databricks SQL · " + expectedTable));
    assert.match(body, /<b>11<\/b>/);
    assert.match(await open.text(), /<b>5<\/b>/);
    assert.match(await (await get("/?status=F")).text(), /<b>6<\/b>/);
    assert.equal(submissions.length, 2);
    const [describe, read] = submissions;
    assert.match(describe.statement, /^DESCRIBE/);
    assert.equal(read.warehouse_id, "wh");
    assert.equal(read.byte_limit, 256 * 1024);
    assert.ok(read.statement.includes(table));
    assert.match(read.statement, /GROUP BY/);
    assert.match(read.statement, /LIMIT/);
    assert.ok(!read.statement.includes(defaults.from));
    assert.ok(read.parameters.some((p) => p.value === defaults.from));
    failureStatus = 503;
    const range = "/?" + new URLSearchParams({ ...oneDay, status: "O" });
    const failure = await get(range);
    assert.equal(failure.status, 503);
    const html = await failure.text();
    assert.ok(html.includes(`value="${day}"`));
    assert.doesNotMatch(html, /private failure|Demo data/);
    assert.equal(submissions.length, 3);
    failureStatus = 403;
    const denied = await get(range);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("retry-after"), null);
    assert.match(await denied.text(), /app owner/);
    failureStatus = 0;
    assert.equal((await get(range)).status, 200);
    assert.equal(submissions.length, 5);
    const retry = submissions.at(-1);

    hold = true;
    const controller = new AbortController();
    const pending = fetch(url + `/?from=${defaults.to}&to=${defaults.to}`, {
      signal: controller.signal,
    });
    await polling.promise;
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(await cancelled.promise, "POST");
    assert.equal(submissions.length, 6);
    assert.equal(tokenRequests, 1);

    if (process.env.SPARK_TEST_PYTHON) {
      await t.test("the staged SELECTs agree with DuckDB for both ranges", () =>
        compareWithSpark(process.env.SPARK_TEST_PYTHON, cwd, [read, retry]),
      );
    }
  },
);
