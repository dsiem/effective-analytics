import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Fiber, Latch, Layer, Logger, Redacted, Schema } from "effect";
import * as TestClock from "effect/testing/TestClock";
import { DatabricksClient } from "../src/index.js";
import { observeRead } from "../src/warehouse.js";

const statements = "/api/2.0/sql/statements";
const sql = DatabricksClient.DatabricksClient;
const select = sql.use((client) => client`SELECT ${"private-value"}`);
const submission = Schema.decodeUnknownSync(
  Schema.Struct({
    statement: Schema.String,
    query_tags: Schema.optional(
      Schema.Tuple([
        Schema.Struct({
          key: Schema.Literal("ea_request_id"),
          value: Schema.String,
        }),
      ]),
    ),
  }),
);
const logEntry = Schema.decodeUnknownSync(
  Schema.Tuple([
    Schema.Literal("Warehouse report"),
    Schema.Struct({
      requestId: Schema.String.check(Schema.isUUID()),
      statementCount: Schema.Natural,
      statementIds: Schema.Array(Schema.String),
      outcome: Schema.String,
    }),
  ]),
);

function fixture(respond: (path: string, requestId?: string) => Response) {
  const calls: string[] = [];
  const queries: ReturnType<typeof submission>[] = [];
  const messages: unknown[] = [];
  const layer = Layer.merge(
    Logger.layer([Logger.make(({ message }) => messages.push(message))]),
    DatabricksClient.layer({
      host: "https://workspace.example",
      warehouseId: "warehouse",
      accessToken: Effect.succeed(Redacted.make("test-token")),
      pollInterval: "1 millis",
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        calls.push(path);
        if (path !== statements) return respond(path);
        const query = submission(await request.json());
        queries.push(query);
        return respond(path, query.query_tags?.[0].value);
      },
    }),
  );
  return { calls, queries, messages, layer };
}

const success = (id: string) =>
  Response.json({
    statement_id: id,
    status: { state: "SUCCEEDED" },
    manifest: { format: "JSON_ARRAY", total_chunk_count: 0 },
  });

test("shared clients correlate planning and execution per read and leave ordinary SQL alone", async () => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const handles = new Map<string, string[]>();
  const { queries, messages, layer } = fixture((_, requestId) => {
    const id = crypto.randomUUID();
    if (requestId !== undefined)
      handles.set(requestId, [...(handles.get(requestId) ?? []), id]);
    return success(id);
  });
  const read = sql.use((client) =>
    Effect.andThen(client`DESCRIBE orders`, select),
  );
  await Effect.runPromise(
    Effect.forEach(
      ids,
      (requestId) => observeRead(read, { report: "orders", requestId }),
      { concurrency: "unbounded" },
    ).pipe(Effect.andThen(select), Effect.provide(layer)),
  );
  assert.deepEqual(queries.pop(), { statement: "SELECT :p1" });
  assert.equal(queries.length, 4);
  for (const id of ids) {
    assert.deepEqual(
      queries
        .filter((q) => q.query_tags?.[0].value === id)
        .map((q) => q.statement),
      ["DESCRIBE orders", "SELECT :p1"],
    );
  }
  assert.deepEqual(
    messages.map((m) => logEntry(m)[1].requestId).sort(),
    ids.sort(),
  );
  for (const entry of messages) {
    const [, log] = logEntry(entry);
    assert.equal(log.statementCount, 2);
    assert.deepEqual(log.statementIds, handles.get(log.requestId));
    assert.equal(log.outcome, "Success");
  }
  assert.doesNotMatch(
    JSON.stringify(messages),
    /private-value|test-token|DESCRIBE|SELECT/,
  );
});

test("invalid references stay out of tags and logs, and lost submissions are never replayed", async () => {
  const { queries, messages, layer } = fixture(() => {
    if (queries.length === 1) return success("sensitive-handle");
    throw new Error("lost submission");
  });
  const read = observeRead(select, {
    report: "orders",
    requestId: "unsafe-input",
  });
  await Effect.runPromise(
    read.pipe(Effect.andThen(Effect.flip(read)), Effect.provide(layer)),
  );
  assert.equal(queries.length, 2);
  assert.equal(messages.length, 2);
  const logs = messages.map((m) => logEntry(m)[1]);
  assert.deepEqual(
    logs.map(({ outcome, statementCount, statementIds }) => [
      outcome,
      statementCount,
      statementIds,
    ]),
    [
      ["Success", 1, []],
      ["Failure", 0, []],
    ],
  );
  assert.notEqual(logs[0]?.requestId, logs[1]?.requestId);
  assert.deepEqual(
    queries,
    logs.map((log) => ({
      statement: "SELECT :p1",
      query_tags: [{ key: "ea_request_id", value: log.requestId }],
    })),
  );
  assert.doesNotMatch(
    JSON.stringify(messages),
    /sensitive-handle|unsafe-input|lost submission/,
  );
});

for (const interrupt of [true, false]) {
  test(
    `known handles survive ${interrupt ? "interruption" : "a lost poll"} and cancellation`,
    { timeout: 5000 },
    async () => {
      const id = crypto.randomUUID();
      const polling = Latch.makeUnsafe();
      const { calls, messages, layer } = fixture((path) => {
        if (path === statements)
          return Response.json({
            statement_id: id,
            status: { state: "RUNNING" },
          });
        if (path.endsWith("/cancel")) return Response.json({});
        polling.openUnsafe();
        return interrupt
          ? Response.json({ statement_id: id, status: { state: "RUNNING" } })
          : new Response(null, { status: 504 });
      });
      await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* observeRead(select, {
            report: "orders",
            requestId: crypto.randomUUID(),
          }).pipe(Effect.forkChild);
          yield* TestClock.adjust("1 millis");
          yield* polling.await;
          if (interrupt) yield* Fiber.interrupt(fiber);
          else yield* Effect.flip(Fiber.join(fiber));
        }).pipe(
          Effect.provide(layer.pipe(Layer.provideMerge(TestClock.layer()))),
        ),
      );
      assert.deepEqual(calls, [
        statements,
        statements + "/" + id,
        statements + "/" + id + "/cancel",
      ]);
      const [, log] = logEntry(messages[0]);
      assert.deepEqual(log.statementIds, [id]);
      assert.equal(log.statementCount, 1);
      assert.equal(log.outcome, interrupt ? "Interrupted" : "Failure");
    },
  );
}
