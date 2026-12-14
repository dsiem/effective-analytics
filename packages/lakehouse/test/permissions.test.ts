import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { isSqlError } from "effect/sql/SqlError";
import { SqlClient } from "effect/sql/SqlClient";
import { lakehouse, makeQueryCache } from "../src/index.js";

test("identical concurrent queries respect row policies and SELECT grants", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE alice;
    CREATE ROLE bob;
    CREATE TABLE orders (owner text, item text);
    INSERT INTO orders VALUES ('alice', 'pens'), ('bob', 'paper');
    GRANT SELECT ON orders TO alice, bob;
    ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
    CREATE POLICY mine ON orders FOR SELECT USING (owner = current_user);
    CREATE TABLE payroll (amount text);
    INSERT INTO payroll VALUES ('42');
    GRANT SELECT ON payroll TO alice;
  `);

  // Simulate only the workspace wire protocol. PostgreSQL decides which rows
  // are visible and whether the role is allowed to query the table at all.
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    assert.equal(
      request.url,
      "https://workspace.example/api/2.0/sql/statements",
    );
    const bearer = request.headers.get("authorization");
    const role =
      bearer === "Bearer token-a"
        ? "alice"
        : bearer === "Bearer token-b"
          ? "bob"
          : undefined;
    assert.ok(role);
    const { statement } = (await request.json()) as { statement: string };
    try {
      const result = await db.transaction(async (tx) => {
        await tx.exec(`SET LOCAL ROLE ${role}`);
        return tx.query<string[]>(statement, [], { rowMode: "array" });
      });
      return Response.json({
        statement_id: crypto.randomUUID(),
        status: { state: "SUCCEEDED" },
        manifest: {
          format: "JSON_ARRAY",
          schema: { columns: result.fields.map(({ name }) => ({ name })) },
          total_chunk_count: 1,
        },
        result: { data_array: result.rows },
      });
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "42501"
      ))
        throw error;
      return Response.json({
        statement_id: crypto.randomUUID(),
        status: {
          state: "FAILED",
          sql_state: error.code,
          error: { error_code: "PERMISSION_DENIED" },
        },
      });
    }
  };

  const payrollRead = await Effect.runPromise(
    makeQueryCache(
      (_: string) => SqlClient.use((sql) => sql`SELECT amount FROM payroll`),
      { capacity: 4, timeToLive: "1 minute" },
    ),
  );
  const report = (refresh = false) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const orders = yield* sql`SELECT item FROM orders`;
      const payroll = yield* Effect.result(
        payrollRead.get("total", { refresh }),
      );
      return { orders, payroll };
    });
  const lake = lakehouse({
    host: "https://workspace.example",
    warehouseId: "test",
  });
  const asUser = (id: string, token: string, refresh = false) =>
    report(refresh).pipe(
      Effect.provide(
        lake.asUser({
          "x-forwarded-user": id,
          "x-forwarded-access-token": token,
        }),
      ),
    );
  const [alice, bob] = await Effect.runPromise(
    Effect.all([asUser("1", "token-a"), asUser("2", "token-b")], {
      concurrency: "unbounded",
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
  );
  assert.deepEqual(alice.orders, [{ item: "pens" }]);
  assert.deepEqual(bob.orders, [{ item: "paper" }]);
  assert.equal(alice.payroll._tag, "Success");
  assert.deepEqual(alice.payroll.success, [{ amount: "42" }]);
  assert.equal(bob.payroll._tag, "Failure");
  assert.ok(isSqlError(bob.payroll.failure));
  assert.equal(bob.payroll.failure.reason._tag, "AuthorizationError");

  await db.exec("REVOKE SELECT ON payroll FROM alice");
  for (const refresh of [true, false]) {
    const after = await Effect.runPromise(
      asUser("1", "token-a", refresh).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      ),
    );
    assert.equal(after.payroll._tag, "Failure");
    assert.ok(isSqlError(after.payroll.failure));
    assert.equal(after.payroll.failure.reason._tag, "AuthorizationError");
  }
});
