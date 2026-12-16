import assert from "node:assert/strict";
import { LakebaseSql } from "@effective-analytics/databricks-lakebase/postgres";
import {
  isViewerDenial,
  warehouse,
} from "@effective-analytics/databricks-sql/warehouse";
import {
  forwardedUserId,
  workspace,
  Workspace,
} from "@effective-analytics/databricks-workspace";
import { Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

const host = "https://workspace.invalid";
const endpoint = "projects/test/branches/main/endpoints/primary";
const identity = workspace(host);
const pool = LakebaseSql.layer({ endpoint, username: "app" }).pipe(
  Layer.provide(
    identity.asApp({
      clientId: "test-app",
      clientSecret: Redacted.make("test-secret"),
      scope: "postgres",
    }),
  ),
);

const calls = [];
// This process runs only the packed consumer. Replace the workspace at its HTTP boundary.
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  const auth = req.headers.get("authorization");
  const { origin, pathname } = new URL(req.url);
  assert.equal(origin, host);
  calls.push([req.method, pathname, auth]);
  if (pathname === "/oidc/v1/token") {
    const form = new URLSearchParams(await req.text());
    assert.equal(form.get("scope"), "postgres");
    return Response.json({
      access_token: "app-token",
      token_type: "Bearer",
      expires_in: 3600,
    });
  }
  if (pathname === "/api/2.0/postgres/" + endpoint) {
    return Response.json({ status: { hosts: { host: "db.invalid" } } });
  }
  assert.equal(pathname, "/api/2.0/sql/statements");
  if (auth === "Bearer expired") return new Response(null, { status: 401 });
  const user = ["alice", "bob"].find((id) => auth === "Bearer token-" + id);
  assert.ok(user);
  return Response.json({
    statement_id: "statement-" + user,
    status: { state: "SUCCEEDED" },
    manifest: {
      format: "JSON_ARRAY",
      total_chunk_count: 1,
      schema: { columns: [{ name: "viewer" }] },
    },
    result: { data_array: [[user]] },
  });
};

const read = (userId) =>
  Effect.gen(function* () {
    assert.equal((yield* Workspace).principal, "user:" + userId);
    // Force first discovery under an active viewer without opening a socket.
    const database = yield* LakebaseSql;
    yield* database.use(() => Effect.void);
    const sql = yield* SqlClient;
    assert.deepEqual(yield* sql`SELECT current_user() AS viewer`, [
      { viewer: userId },
    ]);
    return userId;
  }).pipe(Effect.provide(warehouse({ warehouseId: "test" })));

await Effect.runPromise(
  Effect.gen(function* () {
    const caller = { "x-forwarded-user": "alice" };
    assert.equal(yield* forwardedUserId(caller), "alice");
    const denied = yield* Effect.flip(identity.withViewer(caller)(read));
    assert.equal(denied._tag, "PermissionDenied");
    assert.equal(isViewerDenial(denied), true);
    assert.deepEqual(calls, []);

    const headers = { ...caller, "x-forwarded-access-token": "token-alice" };
    const alice = identity.withViewer(headers);
    headers["x-forwarded-user"] = "bob";
    headers["x-forwarded-access-token"] = "token-bob";
    const bob = identity.withViewer(headers);
    const viewers = yield* Effect.all([alice(read), bob(read)], {
      concurrency: "unbounded",
    });
    assert.deepEqual(viewers, ["alice", "bob"]);
    const expired = identity.withViewer({
      ...headers,
      "x-forwarded-access-token": "expired",
    });
    assert.equal(isViewerDenial(yield* Effect.flip(expired(read))), true);
  }).pipe(Effect.provide(pool)),
);

assert.deepEqual(calls.slice(0, 2), [
  [
    "POST",
    "/oidc/v1/token",
    "Basic " + Buffer.from("test-app:test-secret").toString("base64"),
  ],
  ["GET", "/api/2.0/postgres/" + endpoint, "Bearer app-token"],
]);
assert.deepEqual(
  calls.slice(2).sort((a, b) => a[2].localeCompare(b[2])),
  [
    ["POST", "/api/2.0/sql/statements", "Bearer expired"],
    ["POST", "/api/2.0/sql/statements", "Bearer token-alice"],
    ["POST", "/api/2.0/sql/statements", "Bearer token-bob"],
  ],
);
