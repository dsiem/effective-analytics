import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { workspace, Workspace, viewerRequest } from "../src/index.js";

const host = "https://workspace.example";

test("workspace requests reject invalid origins and paths before transport", async () => {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    calls.push(new Request(input).url);
    return new Response();
  };
  for (const [origin, path] of [
    ["http://workspace.example", "/me"],
    ["https://user@workspace.example", "/me"],
    [host, "//other.example"],
    [host, "https://other.example"],
  ] as const) {
    const failure = await Effect.runPromise(
      Workspace.use((w) => w.request(path)).pipe(
        Effect.provide(
          workspace(origin).asUser({
            "x-forwarded-user": "a",
            "x-forwarded-access-token": "sensitive",
          }),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.flip,
      ),
    );
    assert.equal(failure._tag, "ServiceUnavailable");
    assert.doesNotMatch(JSON.stringify(failure), /sensitive/);
  }
  assert.deepEqual(calls, []);
});

test("viewer requests reject insecure or ambiguous service origins before binding", async () => {
  for (const origin of [
    "http://workspace.example",
    "https://user@workspace.example",
    host + "/path",
    host + "?token=sensitive",
  ]) {
    const error = await Effect.runPromise(Effect.flip(viewerRequest(origin)));
    assert.equal(error._tag, "ServiceUnavailable");
    assert.doesNotMatch(JSON.stringify(error), /sensitive/);
  }
});
