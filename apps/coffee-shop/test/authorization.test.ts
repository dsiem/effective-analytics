import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigProvider, Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { liveReport } from "../src/report.js";

const config = ConfigProvider.fromEnvRecord({
  DATABRICKS_HOST: "workspace.invalid",
  DATABRICKS_WAREHOUSE_ID: "sales",
  DATABRICKS_TOKEN: "app",
});
const day = "2026-12-07";
const headers = (id: string) => ({
  "x-forwarded-user": id,
  "x-forwarded-access-token": "viewer-" + id,
});

test("Coffee Shop reads with each viewer's grants, even with an app token available", async () => {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const auth = req.headers.get("authorization");
    calls.push(auth ?? "");
    if (auth === "Bearer viewer-b") return new Response(null, { status: 403 });
    const row = { day, time: "07:00", product: "Latte", cents: "450" };
    return Response.json({
      statement_id: "sales",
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
          run(day, headers("a")),
          Effect.flip(run(day, headers("b"))),
          Effect.flip(run(day, {})),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepEqual(rows, [
        { day, time: "07:00", product: "Latte", cents: 450 },
      ]);
      assert.equal(denied._tag, "SqlError");
      assert.equal(denied.reason._tag, "AuthorizationError");
      assert.equal(missing._tag, "PermissionDenied");
      assert.deepEqual(calls.sort(), ["Bearer viewer-a", "Bearer viewer-b"]);
      calls.length = 0;
      const shared = yield* liveReport("databricks");
      yield* shared(day, headers("b"));
      assert.deepEqual(calls, ["Bearer app"]);
    }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
});
