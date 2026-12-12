import assert from "node:assert/strict";
import { Effect } from "effect";
import { DatabricksClient } from "../dist/index.js";

// This read-only query works on any warehouse without access to user tables.
const program = Effect.gen(function* () {
  const sql = yield* DatabricksClient.fromEnv();
  const statement = sql`SELECT ${9007199254740993n} AS id, CAST(NULL AS STRING) AS missing, ${sql.param("DECIMAL(20,2)", "123456789012345678.12")} AS amount`;
  assert.deepEqual(yield* statement, [
    {
      id: "9007199254740993",
      missing: null,
      amount: "123456789012345678.12",
    },
  ]);
  const table = yield* sql.arrow(statement);
  assert.equal(table.numRows, 1);
  assert.equal(table.getChild("id")?.get(0), 9007199254740993n);
  assert.equal(table.getChild("missing")?.get(0), null);
  assert.equal(table.getChild("amount")?.type.toString(), "Decimal[20e+2]");
  console.log(
    "Live Databricks query passed with default inline JSON and explicit Arrow",
  );
});

await Effect.runPromise(program);
