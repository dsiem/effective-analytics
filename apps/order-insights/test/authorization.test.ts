import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigProvider, Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { liveReport } from "../src/report.js";

const config = ConfigProvider.fromEnvRecord({
  DATABRICKS_HOST: "workspace.invalid",
  DATABRICKS_WAREHOUSE_ID: "orders",
  DATABRICKS_TOKEN: "app",
});
const filters = {
  from: "1992-01-01",
  to: "1998-12-31",
  status: "all",
} as const;
const headers = (id: string) => ({
  "x-forwarded-user": id,
  "x-forwarded-access-token": "viewer-" + id,
});

test("Order Insights plans and reads with each viewer's grants, even with an app token available", async () => {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const auth = req.headers.get("authorization");
    const { statement } = (await req.json()) as { statement: string };
    const describe = statement.startsWith("DESCRIBE");
    calls.push(auth + (describe ? " plan" : " read"));
    if (auth === "Bearer viewer-b" && !describe)
      return new Response(null, { status: 403 });
    const text = { name: "string", collation: "UTF8_BINARY" };
    const row = describe
      ? {
          json_metadata: JSON.stringify({
            columns: [
              { name: "o_orderpriority", nullable: true, type: text },
              { name: "o_orderstatus", nullable: true, type: text },
              { name: "o_orderdate", nullable: true, type: { name: "date" } },
            ],
          }),
        }
      : { priority: "1-URGENT", status: "O", orders: "5" };
    return Response.json({
      statement_id: "orders",
      status: { state: "SUCCEEDED" },
      manifest: {
        format: "JSON_ARRAY",
        total_chunk_count: 1,
        schema: { columns: Object.keys(row).map((name) => ({ name })) },
      },
      result: { data_array: [Object.values(row)] },
    });
  };
  await Effect.runPromise(
    Effect.gen(function* () {
      const run = yield* liveReport("databricks-user");
      const [rows, denied, missing] = yield* Effect.all(
        [
          run(filters, headers("a")),
          Effect.flip(run(filters, headers("b"))),
          Effect.flip(run(filters, {})),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepEqual(rows, [
        { priority: "1-URGENT", status: "O", orders: 5n },
      ]);
      assert.equal(denied._tag, "SqlError");
      assert.equal(denied.reason._tag, "AuthorizationError");
      assert.equal(missing._tag, "PermissionDenied");
      assert.deepEqual(calls.sort(), [
        "Bearer viewer-a plan",
        "Bearer viewer-a read",
        "Bearer viewer-b plan",
        "Bearer viewer-b read",
      ]);
      calls.length = 0;
      const shared = yield* liveReport("databricks");
      yield* shared(filters, headers("b"));
      assert.deepEqual(calls, ["Bearer app plan", "Bearer app read"]);
    }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
});
