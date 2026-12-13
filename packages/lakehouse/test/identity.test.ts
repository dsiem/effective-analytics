import assert from "node:assert/strict";
import { test } from "node:test";
import { isSqlError, type SqlError } from "effect/sql/SqlError";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { SqlClient } from "effect/sql/SqlClient";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import {
  Workspace,
  genie,
  lakehouse,
  makeQueries,
  warehouse,
  workspace,
} from "../src/index.js";
import { unavailable } from "@effective-analytics/workbench-core/errors";
import { Lakebase } from "../src/lakebase.js";

const host = "https://workspace.example";
const headers = (id: string, token: string) => ({
  "x-forwarded-user": id,
  "x-forwarded-access-token": token,
});
const app = { token: Redacted.make("service") };
const fixture = () => {
  const calls: string[] = [];
  const lake = lakehouse({ host, warehouseId: "test" });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const auth = req.headers.get("authorization");
    assert.ok(auth && auth.startsWith("Bearer "));
    const name = auth.slice("Bearer ".length);
    calls.push(name);
    if (req.url.endsWith("/me")) return Response.json(name);
    if (req.url.endsWith("start-conversation"))
      return Response.json({
        conversation_id: name,
        message: { message_id: "one" },
      });
    if (req.headers.get("accept") === "text/event-stream") {
      const data = JSON.stringify({
        type: "response.created",
        response: { id: "one", conversation_id: name },
      });
      return new Response("event: response.created\ndata: " + data + "\n\n");
    }
    const result = { data_array: [[name]] };
    if (req.method === "GET") return Response.json(result);
    assert.ok(req.url.endsWith("/sql/statements"));
    return Response.json({
      statement_id: "example",
      status: { state: "SUCCEEDED" },
      manifest: {
        format: "JSON_ARRAY",
        schema: { columns: [{ name: "who" }] },
        total_chunk_count: 2,
        total_row_count: 2,
      },
      result,
    });
  };
  return {
    lake,
    calls,
    run: <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.runPromise(
        effect.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
      ),
  };
};

const program = Effect.gen(function* () {
  const workspace = yield* Workspace;
  const { chat, agent } = yield* genie("demo");
  const sql = yield* DatabricksClient.DatabricksClient;
  assert.equal(sql, yield* SqlClient);
  const [me, operation, page, response] = yield* Effect.all(
    [
      workspace.request("/me"),
      chat.submit({ content: "which user?" }),
      sql.jsonPage(sql`SELECT current_user()`, { rowLimit: 2 }),
      agent.submit({ content: "which user?" }),
    ],
    { concurrency: "unbounded" },
  );
  return {
    principal: workspace.principal,
    me,
    chat: operation.conversationId,
    agent: response.conversationId,
    page,
  };
});

test("one concurrent program sends each credential to Workspace, Genie Chat, Agent and SQL", async () => {
  const { lake, run } = fixture();
  const results = await run(
    Effect.all(
      [
        program.pipe(Effect.provide(lake.asUser(headers("a", "alice")))),
        program.pipe(Effect.provide(lake.asUser(headers("b", "bob")))),
        program.pipe(Effect.provide(lake.asApp(app))),
      ],
      { concurrency: "unbounded" },
    ),
  );
  for (const [result, principal, name] of [
    [results[0], "user:a", "alice"],
    [results[1], "user:b", "bob"],
    [results[2], "app", "service"],
  ] as const) {
    assert.equal(result.principal, principal);
    assert.equal(result.me, name);
    assert.equal(result.chat, name);
    assert.equal(result.agent, name);
    assert.deepEqual(result.page.rows, [{ who: name }]);
  }
});

test("a later page requires the original viewer and uses their renewed token", async () => {
  const { lake, run, calls } = fixture();
  const { page } = await run(
    program.pipe(Effect.provide(lake.asUser(headers("a", "first")))),
  );
  assert.ok(page.next);
  const count = calls.length;
  for (const denied of [
    lake.asUser(headers("b", "bob")),
    lake.asApp(app),
    fixture().lake.asUser(headers("a", "alice")),
  ]) {
    const error: SqlError = await run(
      page.next.pipe(Effect.flip, Effect.provide(denied)),
    );
    assert.equal(error.reason._tag, "AuthenticationError");
  }
  assert.equal(
    (await run(Effect.flip(page.next))).reason._tag,
    "AuthenticationError",
  );
  assert.equal(calls.length, count);
  const next = await run(
    page.next.pipe(Effect.provide(lake.asUser(headers("a", "renewed")))),
  );
  assert.deepEqual(next.rows, [{ who: "renewed" }]);
  assert.equal(calls.at(-1), "renewed");
});

test("malformed proxy credentials cannot fall back to app credentials", async () => {
  const { lake, run, calls } = fixture();
  for (const invalid of [
    {},
    headers(" ", "sensitive"),
    headers("a", ""),
    headers("a", "sensitive,second"),
    headers("a,b", "sensitive"),
    { ...headers("a", "sensitive"), "x-forwarded-user": ["a", "b"] },
  ]) {
    const failure = await run(
      program.pipe(
        Effect.provide(lake.asUser(invalid)),
        Effect.flip,
        Effect.provide(lake.asApp(app)),
      ),
    );
    assert.equal(failure._tag, "PermissionDenied");
    assert.doesNotMatch(JSON.stringify(failure), /sensitive/);
  }
  assert.deepEqual(calls, []);
});

test("workspace requests reject invalid origins and paths before transport", async () => {
  const { run, calls } = fixture();
  for (const [origin, path] of [
    ["http://workspace.example", "/me"],
    ["https://user@workspace.example", "/me"],
    [host, "//other.example"],
    [host, "https://other.example"],
  ] as const) {
    const failure = await run(
      Workspace.use((w) => w.request(path)).pipe(
        Effect.provide(workspace(origin).asUser(headers("a", "sensitive"))),
        Effect.flip,
      ),
    );
    assert.equal(failure._tag, "ServiceUnavailable");
    assert.doesNotMatch(JSON.stringify(failure), /sensitive/);
  }
  assert.deepEqual(calls, []);
});

test("the shared Lakebase pool rejects viewer credentials", async () => {
  const { run, calls, lake } = fixture();
  const error = await run(
    Lakebase.use((db) => db.use(() => Effect.void)).pipe(
      Effect.provide(
        Lakebase.layer({ username: "svc", endpoint: "test" }).pipe(
          Layer.provide(lake.asUser(headers("a", "alice"))),
        ),
      ),
      Effect.flip,
    ),
  );
  assert.equal(error._tag, "PermissionDenied");
  assert.deepEqual(calls, []);
});

test("an app page cannot run inside a viewer request", async () => {
  const { lake, run, calls } = fixture();
  const { page } = await run(program.pipe(Effect.provide(lake.asApp(app))));
  assert.ok(page.next);
  const count = calls.length;
  const error = await run(
    page.next.pipe(
      Effect.flip,
      Effect.provide(lake.asUser(headers("a", "alice"))),
    ),
  );
  assert.equal(error.reason._tag, "AuthenticationError");
  assert.equal(calls.length, count);
});

test("warehouse retains the viewer through Layer.provide and refreshes page credentials", async () => {
  const { run, calls } = fixture();
  const identity = workspace(host);
  const viewer = (token: string) =>
    warehouse({ warehouseId: "test" }).pipe(
      Layer.provide(identity.asUser(headers("a", token))),
    );
  const page = await run(
    DatabricksClient.DatabricksClient.use((sql) =>
      sql.jsonPage(sql`SELECT current_user()`, { rowLimit: 2 }),
    ).pipe(Effect.provide(viewer("first"))),
  );
  assert.ok(page.next);
  const next = await run(page.next.pipe(Effect.provide(viewer("renewed"))));
  assert.deepEqual(next.rows, [{ who: "renewed" }]);
  assert.deepEqual(calls, ["first", "renewed"]);
});

test("app pages require a matching active workspace even with a composed warehouse", async () => {
  const { lake, run, calls } = fixture();
  const [{ page }, owner] = await run(
    Effect.all([program, Workspace]).pipe(Effect.provide(lake.asApp(app))),
  );
  assert.ok(page.next);
  const count = calls.length;
  const viewer = warehouse({ warehouseId: "test" }).pipe(
    Layer.provide(workspace(host).asUser(headers("a", "alice"))),
  );
  for (const attempt of [
    page.next.pipe(Effect.provide(viewer)),
    page.next,
    page.next.pipe(Effect.provide(lake.asApp(app))),
  ]) {
    const failure = await run(Effect.flip(attempt));
    assert.equal(failure._tag, "SqlError");
    assert.equal(failure.reason._tag, "AuthenticationError");
  }
  assert.equal(calls.length, count);
  const next = await run(
    page.next.pipe(Effect.provideService(Workspace, owner)),
  );
  assert.deepEqual(next.rows, [{ who: "service" }]);
});

test("OAuth failures stay distinct from warehouse denials and statement timeouts", async (t) => {
  const calls: string[] = [];
  let status = 403;
  t.mock.method(
    globalThis,
    "fetch",
    async (...args: Parameters<typeof fetch>) => {
      calls.push(new Request(...args).url);
      return new Response("private response", { status });
    },
  );
  const lake = lakehouse({ host, warehouseId: "test" });
  const queries = makeQueries(1)({
    deniedMessage: "No table access.",
    unavailable: (cause) => unavailable("warehouse", "Unavailable", cause),
  });
  for (const [code, tag] of [
    [403, "AuthorizationError"],
    [504, "StatementTimeoutError"],
  ] as const) {
    status = code;
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient;
        const workspace = yield* Workspace;
        const failures = [
          yield* Effect.flip(queries.run(sql`SELECT 1`)),
          yield* Effect.flip(workspace.request("/me")),
        ];
        for (const error of failures) {
          assert.equal(error._tag, "ServiceUnavailable");
          assert.ok(isSqlError(error.cause));
          assert.equal(error.cause.reason.operation, "authenticate");
          assert.equal(error.cause.reason._tag, tag);
          assert.doesNotMatch(
            JSON.stringify(error),
            /private response|client-secret/,
          );
        }
      }).pipe(
        Effect.provide(
          lake.asApp({
            clientId: "test",
            clientSecret: Redacted.make("client-secret"),
          }),
        ),
      ),
    );
  }
  assert.deepEqual(calls, Array(4).fill(host + "/oidc/v1/token"));
});
