import assert from "node:assert/strict";
import { test } from "node:test";
import { savedFilter, trip, bytes, fixture } from "./http-fixture.js";

test("invalid query, path and JSON inputs never reach services", async (t) => {
  const { app, calls } = fixture();
  t.after(app.dispose);
  for (const [path, init] of [
    ["/api/overview?zip=invalid", undefined],
    ["/api/patterns?zip=invalid", undefined],
    ["/api/overview?from=2016-02-01&to=2016-01-01", undefined],
    ["/api/trips?from=2016-02-01&to=2016-01-01", undefined],
    ["/api/hotspots?from=2016-02-01&to=2016-01-01", undefined],
    ["/api/hotspots?endpoint=coordinates", undefined],
    [
      "/api/saved-filters",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...savedFilter,
          filters: { from: "2016-02-01", to: "2016-01-01" },
        }),
      },
    ],
    ...[
      { from: "2016-02-01", to: "2016-01-01" },
      { zip: "bad" },
      { to: "2016-02-30" },
    ].map(
      (filters) =>
        [
          "/api/genie",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: "Count", filters }),
          },
        ] as const,
    ),
    ["/api/overview?from=2016-02-31", undefined],
    ["/api/trips?page=0", undefined],
    ["/api/trips?page=2", undefined],
    ["/api/trips?cursor=not-json", undefined],
    ["/api/trips?stream=1", undefined],
    ["/api/trips?sort=unsafe", undefined],
    ["/api/trips?limit=0", undefined],
    ["/api/trips?limit=-1", undefined],
    ["/api/trips?limit=1.5", undefined],
    ["/api/trips?limit=lots", undefined],
    ["/api/trips?limit=2147483647", undefined],
    ["/api/trip-details?tripId=", undefined],
    ["/api/trip-details", undefined],
    ["/api/trip-comment-counts?tripIds=not-json", undefined],
    ...[[], [""], Array(26).fill("trip-1")].map(
      (tripIds) =>
        [
          `/api/trip-comment-counts?tripIds=${encodeURIComponent(JSON.stringify(tripIds))}`,
          undefined,
        ] as const,
    ),
    ["/api/saved-filters?cursor=not-json", undefined],
    [
      `/api/saved-filters?${new URLSearchParams({ q: "x".repeat(201) }).toString()}`,
      undefined,
    ],
    ["/api/saved-filters?ids=not-json", undefined],
    ...[
      null,
      {},
      savedFilter.id,
      [null],
      [1],
      ["bad-id"],
      ["472a6613-2337-1af1-a416-e9b6b61064dd"],
      Array(6).fill(savedFilter.id),
    ].map(
      (ids) =>
        [
          `/api/saved-filters?${new URLSearchParams({ ids: JSON.stringify(ids) }).toString()}`,
          undefined,
        ] as const,
    ),
    ...[
      {},
      {
        id: savedFilter.id,
        pinned: "true",
        updatedAt: "2026-11-13T00:00:00.000000Z",
      },
      { id: "bad-id", pinned: false, updatedAt: "2026-11-13T00:00:00.000000Z" },
      {
        id: savedFilter.id,
        pinned: false,
        updatedAt: "2026-02-30T00:00:00.000000Z",
      },
      { id: savedFilter.id, pinned: false, updatedAt: "2026-11-13T00:00:00Z" },
    ].map(
      (cursor) =>
        [
          `/api/saved-filters?${new URLSearchParams({ cursor: JSON.stringify(cursor) }).toString()}`,
          undefined,
        ] as const,
    ),
    ["/api/genie/bad%20id/messages/message", undefined],
    ["/api/saved-filters/bad-id", { method: "DELETE" }],
    [`/api/saved-filters/${savedFilter.id}`, { method: "DELETE" }],
    [`/api/saved-filters/${savedFilter.id}?version=0`, { method: "DELETE" }],
    [
      `/api/saved-filters/${savedFilter.id}/pin`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: true }),
      },
    ],
    [
      "/api/genie",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      },
    ],
    [
      "/api/genie",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: '{"content":""}',
      },
    ],
    [
      "/api/saved-filters",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...savedFilter, version: 0 }),
      },
    ],
  ] as const) {
    const response = await app.handler(
      new Request(`http://localhost${path}`, init),
    );
    assert.equal(response.status, 400, path);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), {
      error: {
        code: "invalid_request",
        message: "Check the request fields, dates, and ZIP code.",
      },
    });
  }
  assert.deepEqual(calls, []);
});

test("API writes reject foreign browser requests before dispatch", async (t) => {
  const { app, calls } = fixture();
  t.after(app.dispose);
  const id = savedFilter.id;
  for (const [method, path, payload] of [
    ["POST", "/genie", { content: "Count trips" }],
    ["POST", "/analysis-runs", {}],
    ["POST", "/trip-comments", { id, trip, body: "Note" }],
    ["PUT", "/saved-filters", savedFilter],
    ["PATCH", "/saved-filters/" + id + "/pin", { pinned: true, version: 1 }],
    ["DELETE", "/saved-filters/" + id + "?version=1", undefined],
    ["POST", "/genie/c/responses/m/cancel", undefined],
    ["POST", "/genie/c/messages/m/attachments/a/csv", undefined],
  ] as const) {
    for (const headers of [
      new Headers({ "sec-fetch-site": "cross-site" }),
      new Headers({ "sec-fetch-site": "same-site" }),
      new Headers({ origin: "https://other.test" }),
      new Headers({ origin: "null" }),
      new Headers({ origin: "null", "sec-fetch-site": "same-origin" }),
      new Headers({ referer: "https://other.test/page" }),
    ]) {
      if (payload) headers.set("content-type", "application/json");
      const response = await app.handler(
        new Request("https://local.test/api" + path, {
          method,
          headers,
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        }),
      );
      assert.equal(response.status, 400, path);
      assert.match(await response.text(), /same origin/i);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  }
  assert.deepEqual(calls, []);
});

test("JSON submissions require an explicit media type and accept same-origin and API clients", async (t) => {
  const { app, calls } = fixture();
  t.after(app.dispose);
  const submit = (headers: Record<string, string>, path = "/genie") =>
    app.handler(
      new Request("https://local.test/api" + path, {
        method: "POST",
        headers,
        body: bytes({ content: "Count trips" }),
      }),
    );
  for (const path of ["/genie", "/analysis-runs", "/trip-comments"]) {
    const response = await submit({}, path);
    assert.equal(response.status, 400);
    assert.match(await response.text(), /Content-Type/);
  }
  assert.equal((await submit({ "content-type": "text/plain" })).status, 415);
  assert.deepEqual(calls, []);
  const json = { "content-type": "application/json; charset=utf-8" };
  assert.equal((await submit(json)).status, 200);
  assert.equal(
    (await submit({ ...json, origin: "https://local.test" })).status,
    200,
  );
  assert.equal(
    (await submit({ ...json, origin: "http://local.test" })).status,
    400,
  );
  assert.equal(
    (await submit({ ...json, origin: "https://local.test:444" })).status,
    400,
  );
  assert.equal(calls.length, 2);
});
