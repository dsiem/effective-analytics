import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { ApiError, AppApi } from "@effective-analytics/taxi-contracts/api";
import {
  operation,
  savedFilter,
  metadata,
  filters,
  sort,
  trip,
  overview,
  pageCursor,
  firstTripPage,
  nextTripPage,
  fixture,
} from "./http-fixture.js";

test("generated client round-trips typed JSON endpoints through the real HTTP contract", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  await Effect.runPromise(
    Effect.gen(function* () {
      assert.equal(yield* client.viewer.current(), null);
      assert.deepEqual(yield* client.analytics.metadata(), metadata);
      assert.deepEqual(
        yield* client.analytics.overview({ query: filters }),
        overview,
      );
      assert.equal(
        (yield* client.analytics.hotspots({
          query: { ...filters, endpoint: "dropoff" },
        })).matchingTrips,
        10,
      );
      assert.deepEqual(
        yield* client.tripComments.counts({
          query: { tripIds: ["trip-1", "trip-2"] },
        }),
        {},
      );
      assert.deepEqual(
        yield* client.analytics.tripDetails({
          query: { tripId: trip.trip_id },
        }),
        trip,
      );
      const page = yield* client.analytics.trips({
        query: { ...filters, sort, limit: 2 },
      });
      assert.deepEqual(page, firstTripPage);
      assert.ok(page.nextCursor);
      assert.deepEqual(
        yield* client.analytics.tripPage({
          params: { cursor: page.nextCursor },
        }),
        nextTripPage,
      );
      assert.deepEqual(
        yield* client.genie.submit({
          headers: {},
          payload: { content: "Count trips", conversationId: "previous-1" },
        }),
        operation,
      );
      assert.deepEqual(
        yield* client.genie.poll({ headers: {}, params: operation, query: {} }),
        {
          ...operation,
          state: "completed",
          status: "COMPLETED",
        },
      );
      const cancelTarget = {
        conversationId: operation.conversationId,
        responseId: operation.messageId,
      };
      assert.deepEqual(
        yield* client.genie.cancel({ headers: {}, params: cancelTarget }),
        {
          ...operation,
          mode: "agent",
          state: "cancelled",
          status: "CANCELLED",
        },
      );
      assert.deepEqual(
        yield* client.genie.result({
          headers: {},
          params: operation,
          query: {},
        }),
        {
          ...operation,
          text: "Ten trips",
          queries: [],
        },
      );
      const saved = yield* client.savedFilters.save({ payload: savedFilter });
      assert.deepEqual(saved, {
        ...savedFilter,
        version: 1,
        pinned: false,
        author: null,
        is_owner: false,
        created_at: "2026-11-13",
        updated_at: "2026-11-13",
      });
      assert.deepEqual(yield* client.savedFilters.list({ query: {} }), {
        rows: [saved],
        nextCursor: null,
      });
      const pinned = yield* client.savedFilters.pin({
        params: { id: savedFilter.id },
        payload: { version: saved.version, pinned: true },
      });
      assert.equal(pinned.pinned, true);
      assert.equal(pinned.version, 2);
      assert.deepEqual(
        yield* client.savedFilters.remove({
          params: { id: savedFilter.id },
          query: { version: pinned.version },
        }),
        {
          deleted: true,
        },
      );
      assert.deepEqual(yield* client.savedFilters.list({ query: {} }), {
        rows: [],
        nextCursor: null,
      });
    }),
  );
  assert.deepEqual(calls, [
    ["overview", filters],
    ["gps", { ...filters, endpoint: "dropoff" }],
    ["tripCommentCounts", { tripIds: ["trip-1", "trip-2"] }],
    ["tripDetails", trip.trip_id],
    ["trips", { ...filters, sort, limit: 2 }],
    ["tripPage", pageCursor],
    ["submit", { content: "Count trips", conversationId: "previous-1" }],
    ["poll", operation],
    [
      "cancelGenieAgent",
      {
        conversationId: operation.conversationId,
        responseId: operation.messageId,
      },
    ],
    ["result", operation],
    ["save", savedFilter],
    ["pin", { id: savedFilter.id, version: 1, pinned: true }],
    ["remove", savedFilter.id],
  ]);
});

test("generated client rejects reversed dates before sending a request", async (t) => {
  const { app, client, calls } = fixture();
  t.after(app.dispose);
  const result = await Effect.runPromise(
    Effect.result(
      client.analytics.overview({
        query: { from: "2016-02-01", to: "2016-01-01" },
      }),
    ),
  );
  assert.ok(result._tag === "Failure" && Schema.isSchemaError(result.failure));
  assert.deepEqual(calls, []);
});

test("generated client preserves validation codes and messages at the UI boundary", async (t) => {
  const { app } = fixture();
  t.after(app.dispose);
  const response = await app.handler(
    new Request("http://localhost/api/overview?from=2016-02-01&to=2016-01-01"),
  );
  assert.equal(response.status, 400);
  const client = Effect.runSync(
    HttpApiClient.make(AppApi, { baseUrl: "http://localhost" }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, async () =>
        response.clone(),
      ),
    ),
  );
  const request = client.analytics.overview({ query: {} });
  const result = await Effect.runPromise(Effect.result(request));
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure")
    assert.deepEqual(result.failure, {
      error: {
        code: "invalid_request",
        message: "Check the request fields, dates, and ZIP code.",
      },
    });
});

for (const { status, error } of [
  {
    status: 409,
    error: {
      code: "saved_filter_conflict",
      message: "Reload the latest saved filter",
    },
  },
  {
    status: 403,
    error: {
      code: "permission_denied",
      message: "Even Genie needs permission to send this question.",
    },
  },
  {
    status: 502,
    error: {
      code: "workspace_request_failed",
      message: "Databricks rejected the request",
      upstreamStatus: 429,
    },
  },
  {
    status: 504,
    error: { code: "genie_timeout", message: "Submission timed out" },
  },
] as const) {
  test(`UI callers can distinguish ${error.code} without parsing its message`, async () => {
    const client = Effect.runSync(
      HttpApiClient.make(AppApi, { baseUrl: "http://localhost" }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, async () =>
          Response.json({ error }, { status }),
        ),
      ),
    );
    const failure =
      error.code === "saved_filter_conflict"
        ? await Effect.runPromise(
            Effect.flip(client.savedFilters.save({ payload: savedFilter })),
          )
        : await Effect.runPromise(
            Effect.flip(
              client.genie.submit({
                headers: {},
                payload: { content: "Count trips" },
              }),
            ),
          );
    assert.ok(Schema.is(ApiError)(failure));
    assert.equal(failure.error.code, error.code);
    assert.equal(failure.error.message, error.message);
    assert.equal(
      "upstreamStatus" in failure.error
        ? failure.error.upstreamStatus
        : undefined,
      "upstreamStatus" in error ? error.upstreamStatus : undefined,
    );
  });
}

test("generated client rejects an unexpected success response", async () => {
  const client = Effect.runSync(
    HttpApiClient.make(AppApi, { baseUrl: "http://localhost" }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, async () =>
        Response.json({ trips: "wrong" }),
      ),
    ),
  );
  const result = await Effect.runPromise(
    Effect.result(client.analytics.metadata()),
  );
  assert.equal(result._tag, "Failure");
  if (result._tag === "Failure")
    assert.ok(Schema.isSchemaError(result.failure));
});

test(
  "UI cancellation aborts a generated-client response body after headers arrive",
  {
    timeout: 5000,
  },
  async () => {
    let signal: AbortSignal | null | undefined;
    let bodyStarted!: () => void;
    const reading = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      signal = init?.signal;
      return new Response(
        new ReadableStream({
          start(controller) {
            signal?.addEventListener(
              "abort",
              () => controller.error(new Error("aborted")),
              { once: true },
            );
            bodyStarted();
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    };
    const client = Effect.runSync(
      Effect.gen(function* () {
        return yield* HttpApiClient.makeWith(AppApi, {
          baseUrl: "http://localhost",
          httpClient: HttpClient.withScope(yield* HttpClient.HttpClient),
        });
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      ),
    );
    const controller = new AbortController();
    const pending = Effect.runPromise(
      client.analytics.metadata().pipe(Effect.scoped),
      {
        signal: controller.signal,
      },
    );
    const rejected = assert.rejects(pending);
    await reading;
    controller.abort();
    await rejected;
    assert.equal(signal?.aborted, true);
  },
);
