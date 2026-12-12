import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Redacted, Stream } from "effect";
import { DatabricksClient } from "../src/index.js";

const manifest = {
  format: "JSON_ARRAY",
  schema: {
    columns: [
      { name: "zip", type_name: "STRING" },
      { name: "fare", type_name: "DOUBLE" },
      { name: "id", type_name: "LONG" },
      { name: "total", type_name: "DECIMAL" },
      { name: "paid", type_name: "BOOLEAN" },
    ],
  },
  total_chunk_count: 2,
  total_row_count: 2,
};

const first = {
  chunk_index: 0,
  next_chunk_index: 1,
  row_count: 1,
  data_array: [["00123", "42.75", "9007199254740993", "8.0200", "false"]],
};
const second = {
  chunk_index: 1,
  row_offset: 1,
  row_count: 1,
  data_array: [[null, null, null, null, null]],
};

const warehouse = (meta: unknown, firstChunk: unknown, nextChunk?: unknown) => {
  const chunkRequests: string[] = [];
  const path = "/api/2.0/sql/statements";
  const layer = DatabricksClient.layer({
    host: "https://workspace.example",
    warehouseId: "warehouse",
    accessToken: Effect.succeed(Redacted.make("token")),
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.equal(url.hostname, "workspace.example");
      if (url.pathname === path) {
        return Response.json({
          statement_id: "id",
          status: { state: "SUCCEEDED" },
          manifest: meta,
          result: firstChunk,
        });
      }
      chunkRequests.push(url.pathname);
      return Response.json(nextChunk);
    },
  });
  const rows = Stream.unwrap(
    Effect.map(
      DatabricksClient.DatabricksClient,
      (sql) => sql`SELECT * FROM trips`.stream,
    ),
  ).pipe(Stream.provide(layer));
  return { rows, chunkRequests };
};

test("inline rows preserve wire values and fetch later chunks on demand", async () => {
  const server = warehouse(manifest, first, second);
  const chunks = server.rows.pipe(Stream.chunks);
  const firstRow = {
    zip: "00123",
    fare: "42.75",
    id: "9007199254740993",
    total: "8.0200",
    paid: "false",
  };
  assert.deepEqual(
    await Effect.runPromise(Stream.runCollect(chunks.pipe(Stream.take(1)))),
    [[firstRow]],
  );
  assert.deepEqual(server.chunkRequests, []);
  assert.deepEqual(await Effect.runPromise(Stream.runCollect(chunks)), [
    [firstRow],
    [{ zip: null, fare: null, id: null, total: null, paid: null }],
  ]);
  assert.deepEqual(server.chunkRequests, [
    "/api/2.0/sql/statements/id/result/chunks/1",
  ]);
});

test("inline streams fetch an omitted first chunk when the manifest declares one", async () => {
  const server = warehouse(
    {
      format: "JSON_ARRAY",
      schema: { columns: [{ name: "id" }] },
      total_chunk_count: 1,
    },
    undefined,
    { chunk_index: 0, data_array: [["42"]] },
  );
  assert.deepEqual(await Effect.runPromise(Stream.runCollect(server.rows)), [
    { id: "42" },
  ]);
  assert.deepEqual(server.chunkRequests, [
    "/api/2.0/sql/statements/id/result/chunks/0",
  ]);
});

test("inline statements check supplied results even when no chunks are declared", async () => {
  const empty = { ...manifest, total_chunk_count: 0, total_row_count: 0 };
  for (const result of [undefined, { data_array: [] }]) {
    const server = warehouse(empty, result);
    assert.deepEqual(
      await Effect.runPromise(Stream.runCollect(server.rows)),
      [],
    );
    assert.deepEqual(server.chunkRequests, []);
  }
  for (const total_row_count of [0, undefined]) {
    const server = warehouse(
      { ...empty, total_row_count },
      { data_array: first.data_array },
    );
    const error = await Effect.runPromise(
      server.rows.pipe(Stream.runCollect, Effect.flip),
    );
    assert.equal(error.reason.operation, "decodeJson");
    assert.match(
      error.reason.message ?? "",
      /row count does not match manifest/,
    );
    assert.deepEqual(server.chunkRequests, []);
  }
});

test("inline streams fail for truncated, malformed, or incomplete results", async () => {
  for (const [meta, chunk, operation, message] of [
    [
      { ...manifest, truncated: true },
      second,
      "manifest",
      /Truncated inline JSON/,
    ],
    [
      { ...manifest, schema: { columns: [{ name: "a" }, { name: "a" }] } },
      second,
      "manifest",
      /Duplicate inline JSON column names/,
    ],
    [
      manifest,
      { ...second, data_array: [["x"]] },
      "decodeJson",
      /Invalid inline JSON row/,
    ],
    [
      manifest,
      { ...second, data_array: [["x", 42, "1", "0", "false"]] },
      "decodeJson",
      /Invalid inline JSON chunk/,
    ],
    [
      manifest,
      { ...second, row_count: 2 },
      "decodeJson",
      /does not match result metadata/,
    ],
    [
      manifest,
      { ...second, row_offset: 0 },
      "decodeJson",
      /does not match result metadata/,
    ],
    [
      manifest,
      { ...second, chunk_index: 0 },
      "decodeJson",
      /does not match result metadata/,
    ],
    [
      { ...manifest, total_row_count: 3 },
      second,
      "decodeJson",
      /row count does not match manifest/,
    ],
  ] as const) {
    const error = await Effect.runPromise(
      warehouse(meta, first, chunk).rows.pipe(Stream.runCollect, Effect.flip),
    );
    assert.equal(error.reason.operation, operation);
    assert.match(error.reason.message ?? "", message);
  }
});
