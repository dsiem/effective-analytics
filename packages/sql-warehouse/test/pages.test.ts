import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Fiber, Latch, Layer, Redacted } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { DatabricksClient, ResultPage } from "../src/index.js";

const path = "/api/2.0/sql/statements";
const id = "page-test";
const statusPath = `${path}/${id}`;
const makeLayer = (fetch: typeof globalThis.fetch) =>
  DatabricksClient.layer({
    host: "https://workspace.example",
    warehouseId: "warehouse",
    accessToken: Effect.succeed(Redacted.make("test-token")),
    pollInterval: "1 millis",
    byteLimit: 4096,
    fetch,
  });

const complete = (manifest: unknown, result?: unknown) => ({
  statement_id: id,
  status: { state: "SUCCEEDED" },
  manifest,
  result,
});
const manifest = {
  format: "JSON_ARRAY",
  schema: { columns: [{ name: "id" }] },
  chunks: [
    { chunk_index: 0, row_offset: 0, row_count: 1 },
    { chunk_index: 1, row_offset: 1, row_count: 1 },
  ],
  total_chunk_count: 2,
  total_row_count: 2,
  truncated: true,
};

test("page queries return named rows with a single bound submission", async () => {
  const first =
    JSON.stringify(
      complete(manifest, {
        chunk_index: 0,
        next_chunk_index: 1,
        row_count: 1,
        data_array: [["é"]],
      }),
      null,
      3,
    ) + "\n";
  const second =
    '{ "chunk_index":1, "row_offset":1, "row_count":1, "data_array": [ ["\\u0061"] ] }\r\n';
  const requests: string[] = [];
  const layer = makeLayer(async (input, init) => {
    const request = new Request(input, init);
    const { origin, pathname } = new URL(request.url);
    requests.push(pathname);
    assert.equal(origin, "https://workspace.example");
    assert.equal(request.headers.get("authorization"), "Bearer test-token");
    if (pathname === path) {
      const body = await request.json();
      assert.equal(request.method, "POST");
      assert.deepEqual(body, {
        statement: "SELECT :p1",
        parameters: [{ name: "p1", type: "BIGINT", value: "123" }],
        row_limit: 2,
        byte_limit: 4096,
        format: "JSON_ARRAY",
        disposition: "INLINE",
        wait_timeout: "0s",
        warehouse_id: "warehouse",
      });
      return Response.json({ statement_id: id, status: { state: "PENDING" } });
    }
    assert.equal(request.method, "GET");
    return new Response(pathname === statusPath ? first : second);
  });
  const { page, continuation } = await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* DatabricksClient.DatabricksClient;
      const page = yield* sql.jsonPage(sql`SELECT ${123}`, { rowLimit: 2 });
      assert.ok(page.next);
      assert.deepEqual(requests, [path, statusPath]);
      const continuation = yield* page.next;
      assert.deepEqual(yield* page.next, continuation);
      return { page, continuation };
    }).pipe(Effect.provide(layer)),
  );
  assert.equal(page.truncated, true);
  assert.deepEqual(page.rows, [{ id: "é" }]);
  assert.deepEqual(continuation, {
    rows: [{ id: "a" }],
    next: null,
    truncated: true,
  });
  assert.deepEqual(requests, [
    path,
    statusPath,
    `${statusPath}/result/chunks/1`,
    `${statusPath}/result/chunks/1`,
  ]);
});

test(
  "a continuation gets a fresh deadline and can be replayed after timeout",
  { timeout: 5000 },
  async () => {
    const started = Latch.makeUnsafe();
    let reads = 0;
    const layer = DatabricksClient.layer({
      host: "https://workspace.example",
      warehouseId: "warehouse",
      accessToken: Effect.succeed(Redacted.make("test")),
      queryTimeout: "1 second",
      requestTimeout: "10 seconds",
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "POST")
          return Response.json(complete(manifest, { data_array: [["first"]] }));
        if (++reads === 1) {
          started.openUnsafe();
          return new Promise((_resolve, reject) =>
            request.signal.addEventListener(
              "abort",
              () => reject(request.signal.reason),
              { once: true },
            ),
          );
        }
        return Response.json({ data_array: [["second"]] });
      },
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* DatabricksClient.DatabricksClient;
        const first = yield* sql.jsonPage(sql`SELECT id`, { rowLimit: 2 });
        assert.ok(first.next);
        yield* TestClock.adjust("1 hour");
        const fiber = yield* first.next.pipe(Effect.flip, Effect.forkChild);
        yield* started.await;
        yield* TestClock.adjust("1 second");
        const error = yield* Fiber.join(fiber);
        assert.equal(error.reason.operation, "query");
        assert.partialDeepStrictEqual(error.reason.cause, {
          statementId: id,
          reason: "StatementTimeoutError",
        });
        assert.deepEqual((yield* first.next).rows, [{ id: "second" }]);
      }).pipe(
        Effect.provide(layer.pipe(Layer.provideMerge(TestClock.layer()))),
      ),
    );
  },
);

test("pages check supplied results even when no chunks are declared", async () => {
  const empty = {
    format: "JSON_ARRAY",
    total_chunk_count: 0,
    total_row_count: 0,
  };
  const read = (result: unknown) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* DatabricksClient.DatabricksClient;
        return yield* sql.jsonPage(sql`SELECT 1 WHERE false`, { rowLimit: 1 });
      }).pipe(
        Effect.provide(
          makeLayer(async (input) => {
            assert.equal(
              new URL(input instanceof Request ? input.url : input).pathname,
              path,
            );
            return Response.json(complete(empty, result));
          }),
        ),
      ),
    );
  for (const result of [undefined, { data_array: [] }]) {
    assert.deepEqual(await read(result), {
      rows: [],
      next: null,
      truncated: false,
    });
  }
  await assert.rejects(
    read({ data_array: [["row"]] }),
    /row count does not match manifest/,
  );
});

test("pages reject failures, external links and byte-limit truncation", async () => {
  const first = complete(manifest, { data_array: [["first"]] });
  const secret = "https://storage.example/signed-secret";
  const external = {
    data_array: [["row"]],
    external_links: [{ external_link: secret }],
  };
  for (const [method, payload] of [
    ["first", complete(manifest)],
    ["first", complete(manifest, external)],
    ["chunk", external],
    [
      "first",
      complete({ ...manifest, total_row_count: 1 }, { data_array: [["row"]] }),
    ],
    ["first", { statement_id: id, status: { state: "FAILED" } }],
    ["chunk", { chunk_index: 99, data_array: [["row"]] }],
  ] as const) {
    const failure = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* DatabricksClient.DatabricksClient;
        const query = sql.jsonPage(sql`SELECT 1`, { rowLimit: 2 });
        if (method === "first") return yield* Effect.flip(query);
        const page = yield* query;
        assert.ok(page.next);
        return yield* Effect.flip(page.next);
      }).pipe(
        Effect.provide(
          makeLayer(async (input, init) => {
            const request = new Request(input, init);
            return Response.json(
              method === "chunk" && request.method === "POST" ? first : payload,
            );
          }),
        ),
      ),
    );
    assert.doesNotMatch(JSON.stringify(failure), /signed-secret/);
  }
});

test("a denied poll cancels the known page statement and preserves its identity", async () => {
  const requests: string[] = [];
  const error = await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* DatabricksClient.DatabricksClient;
      return yield* Effect.flip(sql.jsonPage(sql`SELECT 1`, { rowLimit: 2 }));
    }).pipe(
      Effect.provide(
        makeLayer(async (input) => {
          const { pathname } = new URL(
            input instanceof Request ? input.url : input,
          );
          requests.push(pathname);
          if (pathname === path)
            return Response.json({
              statement_id: id,
              status: { state: "RUNNING" },
            });
          return new Response(null, {
            status: pathname === statusPath ? 403 : 204,
          });
        }),
      ),
    ),
  );
  assert.deepEqual(requests, [path, statusPath, statusPath + "/cancel"]);
  assert.equal(error.reason._tag, "AuthorizationError");
  assert.deepEqual(error.reason.cause, { statementId: id });
});

test("a page policy encloses retrieval and row mapping on every replay", async () => {
  let admitted = false;
  let permits = 0;
  const mapped: string[] = [];
  const read = Effect.sync(() => {
    assert.ok(admitted);
    return { rows: ["third"], truncated: false, next: null };
  });
  const first = Effect.sync(() => {
    assert.ok(admitted);
    return { rows: ["first", "second"], truncated: false, next: read };
  });
  const pages = ResultPage.mapRowsEffect(first, (row) =>
    Effect.sync(() => {
      assert.ok(admitted);
      mapped.push(row);
      return row.length;
    }),
  );
  const result = ResultPage.withRead(pages, (operation) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        assert.equal(admitted, false);
        admitted = true;
        permits++;
      }),
      () => operation,
      () =>
        Effect.sync(() => {
          admitted = false;
        }),
    ),
  );
  const page = await Effect.runPromise(result);
  assert.deepEqual(page.rows, [5, 6]);
  assert.deepEqual(mapped, ["first", "second"]);
  const replay = page.next;
  assert.ok(replay);
  assert.deepEqual(await Effect.runPromise(replay), {
    rows: [5],
    truncated: false,
    next: null,
  });
  assert.deepEqual(await Effect.runPromise(replay), {
    rows: [5],
    truncated: false,
    next: null,
  });
  assert.deepEqual(mapped, ["first", "second", "third", "third"]);
  assert.equal(permits, 3);
});
