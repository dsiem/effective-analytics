import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigProvider, Effect } from "effect";
import { live } from "../../apps/order-insights/dist/src/live.js";
import { defaults } from "../../apps/order-insights/dist/src/report.js";
import { warehouseFetch } from "../../apps/taxi-workbench/server/test/warehouse-fixture.ts";
import { makeSparkSession } from "../../packages/query/test/spark-session.ts";

test("Order Insights runs the warehouse plan on Spark and reuses status counts", async (t) => {
  const python = process.env.SPARK_TEST_PYTHON;
  if (!python)
    return t.skip("Set SPARK_TEST_PYTHON to a Python with PySpark 4 installed");
  const execute = await makeSparkSession(t, python);
  await execute(`CREATE TABLE spark_catalog.default.orders (
    o_orderdate DATE, o_orderstatus STRING, o_orderpriority STRING
  ) USING parquet`);
  await execute(`INSERT INTO spark_catalog.default.orders VALUES
    (DATE '1995-01-01', 'O', '1-URGENT'),
    (DATE '1995-12-31', 'F', '5-LOW'),
    (DATE '1994-12-31', 'O', '1-URGENT'),
    (NULL, 'O', '1-URGENT')`);

  // DESCRIBE binds the table as a parameter. SELECT uses its quoted name.
  const local = (text) =>
    text?.replaceAll(
      "`samples`.`tpch`.`orders`",
      "`spark_catalog`.`default`.`orders`",
    ) ?? null;
  let submissions = 0;
  t.mock.method(
    globalThis,
    "fetch",
    warehouseFetch(async (sql, _, parameters) => {
      submissions++;
      const args = Object.fromEntries(
        parameters.map(({ name, value }) => [name, local(value)]),
      );
      return execute(local(sql), args);
    }),
  );
  const config = ConfigProvider.fromEnv({
    env: {
      DATABRICKS_HOST: "https://workspace.invalid",
      DATABRICKS_WAREHOUSE_ID: "test",
      DATABRICKS_TOKEN: "test",
    },
  });
  const run = await Effect.runPromise(
    live.pipe(Effect.provideService(ConfigProvider.ConfigProvider, config)),
  );
  const get = async (filters) =>
    (await Effect.runPromise(run({ ...defaults, ...filters }))).rows;
  assert.equal((await get({})).length, 2);
  assert.deepEqual(await get({ status: "O" }), [
    { priority: "1-URGENT", status: "O", orders: 1n },
  ]);
  assert.equal(submissions, 2);
  assert.deepEqual(await get({ from: defaults.to }), [
    { priority: "5-LOW", status: "F", orders: 1n },
  ]);
  assert.equal(submissions, 3);
  assert.deepEqual(await get({ from: "1997-01-01", to: "1997-01-02" }), []);
});
