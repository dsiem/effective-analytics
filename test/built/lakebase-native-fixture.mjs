import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Cause, Exit, Redacted, Effect } from "effect";
import { snakeToCamel } from "effect/String";
import * as Reactivity from "effect/reactivity/Reactivity";
import { PgClient } from "@effect/sql-pg";
import {
  withPostgres,
  withTestActor,
  createTestRoles,
  assertRuntimeRole,
  assertSqlDenied,
} from "@effective-analytics/databricks-lakebase/testing";

// Verify the default socket transport, negative controls and cleanup on failure.
let directory;
const failure = new Error("fixture callback failed");
await assert.rejects(
  withPostgres(async (config) => {
    directory = config.host;
    assert.equal(config.ssl, false);
    await Effect.runPromise(
      Effect.gen(function* () {
        const connect = (login) =>
          PgClient.make({ ...config, ...login, maxConnections: 1 });
        const admin = yield* connect();
        const names = { owner: "owner", runtime: "runtime" };
        const roles = yield* createTestRoles(admin, names);
        const owner = yield* connect(roles.owner);
        const sql = yield* connect({
          ...roles.runtime,
          transformResultNames: snakeToCamel,
        });
        yield* owner`CREATE SCHEMA records`;
        yield* owner`CREATE TABLE records.notes (id int)`;
        yield* owner`CREATE VIEW records.summary AS SELECT id FROM records.notes`;
        yield* owner`GRANT USAGE ON SCHEMA records TO runtime`;
        const check = (options = {}) =>
          assertRuntimeRole(sql, {
            ...names,
            schema: "records",
            tables: [],
            ...options,
          });
        yield* check();
        assert.deepEqual(yield* sql`SELECT current_user AS runtime_role`, [
          { runtimeRole: names.runtime },
        ]);
        const fails = (effect) =>
          Effect.gen(function* () {
            const result = yield* Effect.exit(effect);
            assert.ok(
              Exit.isFailure(result) &&
                result.cause.reasons.some(
                  (r) =>
                    Cause.isDieReason(r) &&
                    r.defect instanceof assert.AssertionError,
                ),
            );
          });
        const bind = (actorId, effect) =>
          withTestActor(sql, { workspaceId: "one", actorId }, effect);
        yield* fails(bind("alice", bind("bob", sql`SELECT 1`)));
        yield* fails(check({ tables: ["notes"] }));
        yield* fails(check({ views: ["summary"] }));
        yield* admin`GRANT owner TO runtime`;
        yield* fails(check());
        yield* fails(assertSqlDenied(sql`SELECT 1`));
        yield* fails(assertSqlDenied(sql`SELECT 1 / 0`));
      }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
    );
    throw failure;
  }),
  (error) => error === failure,
);
assert.ok(directory && !existsSync(directory));

await withPostgres(
  async ({ port, caFile, password }) => {
    execFileSync(process.execPath, ["consumer.mjs"], {
      stdio: ["pipe", "inherit", "inherit"],
      input: Redacted.value(password),
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_EXTRA_CA_CERTS: caFile,
        FIXTURE_PORT: String(port),
      },
    });
  },
  { tls: true },
);
