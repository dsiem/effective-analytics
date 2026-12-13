import assert from "node:assert/strict";
import { test } from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { ConfigProvider, Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
} from "effect/http";
import { HttpApi, HttpApiGroup, HttpApiBuilder } from "effect/http-api";
import { report as httpReport } from "@effective-analytics/query/http";
import { handler } from "@effective-analytics/query/http/server";
import { isViewerDenial, liveReport, report } from "../src/report.js";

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
      const forRequest = yield* liveReport("databricks-user");
      const [rows, denied, missing] = yield* Effect.all(
        [
          forRequest(headers("a")).all({ day }),
          Effect.flip(forRequest(headers("b")).all({ day })),
          Effect.flip(forRequest({}).all({ day })),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepEqual(rows, [
        { day, time: "07:00", product: "Latte", cents: 450 },
      ]);
      assert.equal(denied._tag, "SqlError");
      assert.equal(denied.reason._tag, "AuthorizationError");
      assert.equal(missing._tag, "PermissionDenied");
      assert.ok(isViewerDenial("databricks-user", denied));
      assert.ok(isViewerDenial("databricks-user", missing));
      assert.equal(isViewerDenial("databricks", denied), false);
      assert.deepEqual(calls.sort(), ["Bearer viewer-a", "Bearer viewer-b"]);
      calls.length = 0;
      const endpoint = httpReport("sales", report);
      const api = HttpApi.make("coffee").add(
        HttpApiGroup.make("reports").add(endpoint.endpoint),
      );
      const routes = HttpApiBuilder.group(api, "reports", (group) =>
        group.handleAll({
          sales: handler(
            endpoint,
            (input) =>
              Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                return yield* forRequest(request.headers)
                  .all(input)
                  .pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
              }),
            {
              classifyError: (error) =>
                isViewerDenial("databricks-user", error) ? 403 : undefined,
            },
          ),
        }),
      );
      const app = HttpRouter.toWebHandler(
        HttpApiBuilder.layer(api).pipe(
          Layer.provide(routes),
          Layer.provideMerge(HttpServer.layerServices),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(app.dispose));
      const post = (viewer?: string) =>
        Effect.promise(() =>
          app.handler(
            new Request("http://localhost/sales", {
              method: "POST",
              headers: {
                ...(viewer ? headers(viewer) : {}),
                "content-type": "application/json",
              },
              body: JSON.stringify({ day }),
            }),
          ),
        );
      const [alice, bob] = yield* Effect.all([post("a"), post("b")], {
        concurrency: "unbounded",
      });
      assert.equal(alice.status, 200);
      assert.deepEqual(yield* Effect.promise(() => alice.json()), rows);
      const anonymous = yield* post();
      assert.equal(anonymous.status, 403);
      assert.deepEqual(yield* Effect.promise(() => anonymous.json()), {
        _tag: "Forbidden",
      });
      assert.equal(bob.status, 403);
      assert.deepEqual(yield* Effect.promise(() => bob.json()), {
        _tag: "Forbidden",
      });
      assert.deepEqual(calls.sort(), ["Bearer viewer-a", "Bearer viewer-b"]);
      calls.length = 0;
      const shared = yield* liveReport("databricks");
      yield* shared(headers("b")).all({ day });
      assert.deepEqual(calls, ["Bearer app"]);
    }).pipe(
      Effect.scoped,
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
});

test("a shared OAuth outage retains the retryable SQL connection failure", async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (...args: Parameters<typeof fetch>) => {
      calls.push(new Request(...args).url);
      return new Response(null, { status: 503 });
    },
  );
  const failure = await Effect.runPromise(
    Effect.gen(function* () {
      const forRequest = yield* liveReport("databricks");
      return yield* Effect.flip(forRequest({}).all({ day }));
    }).pipe(
      Effect.scoped,
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord({
          DATABRICKS_HOST: "workspace.invalid",
          DATABRICKS_WAREHOUSE_ID: "sales",
          DATABRICKS_CLIENT_ID: "client",
          DATABRICKS_CLIENT_SECRET: "test",
        }),
      ),
    ),
  );
  assert.deepEqual(calls, ["https://workspace.invalid/oidc/v1/token"]);
  assert.equal(failure._tag, "SqlError");
  assert.equal(failure.reason._tag, "ConnectionError");
  assert.equal(failure.reason.operation, "authenticate");
  assert.equal(failure.isRetryable, true);
  assert.equal(isViewerDenial("databricks", failure), false);
});

test("app reads coalesce by day, expire, and retry failures without shipping the whole week", async () => {
  const submissions: string[][] = [];
  const parameters = Schema.decodeUnknownSync(
    Schema.Struct({
      parameters: Schema.Array(Schema.Struct({ value: Schema.String })),
    }),
  );
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = await request.text();
    assert.ok(Buffer.byteLength(body) < 11000);
    const values = parameters(JSON.parse(body)).parameters.map((p) => p.value);
    submissions.push(values);
    if (submissions.length === 1) return new Response(null, { status: 503 });
    return Response.json({
      statement_id: "sales",
      status: { state: "SUCCEEDED" },
      manifest: {
        format: "JSON_ARRAY",
        total_chunk_count: 1,
        schema: { columns: [] },
      },
      result: { data_array: [] },
    });
  };
  await Effect.runPromise(
    Effect.gen(function* () {
      const shared = yield* liveReport("databricks");
      const monday = shared({}).all({ day });
      const failure = yield* Effect.flip(monday);
      assert.equal(failure._tag, "SqlError");
      yield* Effect.all([monday, monday, monday], { concurrency: "unbounded" });
      yield* monday;
      assert.equal(submissions.length, 2);
      assert.equal(submissions[1]?.length, 23 * 4 + 1);
      const tuesday = "2026-12-08";
      yield* shared({}).all({ day: tuesday });
      assert.equal(submissions.length, 3);
      assert.equal(submissions[2]?.length, 28 * 4 + 1);
      assert.ok(!submissions[2]?.includes(day));
      yield* TestClock.adjust("61 seconds");
      yield* monday;
      assert.equal(submissions.length, 4);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestClock.layer()),
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
});
