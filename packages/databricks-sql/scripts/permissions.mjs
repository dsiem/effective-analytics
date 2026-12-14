import assert from "node:assert/strict";
import { Config, Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { warehouseSession } from "../dist/warehouse.js";

// Read only. Both identities must be allowed to use the same warehouse.
// Only the first may SELECT the configured table.
const verify = Effect.gen(function* () {
  const host = yield* Config.String("DATABRICKS_HOST");
  const warehouseId = yield* Config.String("DATABRICKS_WAREHOUSE_ID");
  const table = yield* Config.String("DATABRICKS_SQL_TEST_TABLE");
  const allowed = yield* Config.Redacted("DATABRICKS_SQL_READER_TOKEN");
  const restricted = yield* Config.Redacted("DATABRICKS_SQL_RESTRICTED_TOKEN");
  const session = warehouseSession({ host, warehouseId });
  const read = Effect.gen(function* () {
    const sql = yield* SqlClient;
    const [row] = yield* sql`SELECT current_user() AS viewer`;
    const result = yield* Effect.result(
      sql`SELECT 1 FROM ${sql(table)} LIMIT 1`,
    );
    return { viewer: row?.viewer, result };
  });
  const run = (id, token) =>
    read.pipe(
      Effect.provide(
        session.asUser({
          "x-forwarded-user": id,
          "x-forwarded-access-token": Redacted.value(token),
        }),
      ),
    );
  const [a, b] = yield* Effect.all(
    [run("reader", allowed), run("restricted", restricted)],
    { concurrency: 2 },
  );
  assert.ok(
    a.viewer && b.viewer && a.viewer !== b.viewer,
    "Expected two distinct SQL users",
  );
  assert.ok(
    a.result._tag === "Success",
    "Reader could not query the test table",
  );
  assert.ok(
    b.result._tag === "Failure" &&
      b.result.failure.reason._tag === "AuthorizationError",
    "Expected an authorization denial for the second user",
  );
  console.log(
    "Two distinct Databricks users confirmed. Reader granted, restricted user denied.",
  );
});

await Effect.runPromise(verify);
