import assert from "node:assert/strict";
import { Effect, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { workspace } from "@effective-analytics/databricks-workspace";
import { genie } from "@effective-analytics/databricks-genie/workspace";

await Effect.runPromise(
  Effect.gen(function* () {
    const { chat } = yield* genie("demo");
    const denied = yield* Effect.flip(
      chat.submit({ content: "Show my report" }),
    );
    assert.equal(denied._tag, "PermissionDenied");
  }).pipe(
    Effect.provide(
      workspace("https://workspace.example").asApp({
        token: Redacted.make("app"),
      }),
    ),
    Effect.provideService(FetchHttpClient.Fetch, async (input, init) => {
      const url = new URL(new Request(input, init).url);
      assert.match(url.pathname, /start-conversation$/);
      return new Response(null, { status: 403 });
    }),
  ),
);
