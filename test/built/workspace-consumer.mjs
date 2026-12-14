import assert from "node:assert/strict";
import { Effect, Redacted, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  workspace,
  UpstreamError,
} from "@effective-analytics/databricks-workspace";
import { job } from "@effective-analytics/databricks-workspace/jobs";
import { genie } from "@effective-analytics/databricks-genie/workspace";

await Effect.runPromise(
  Effect.gen(function* () {
    const runs = yield* job({
      jobId: 7,
      parameters: Schema.Struct({}),
      readReport: () => Effect.succeedNone,
    });
    const invalid = yield* Effect.flip(runs.list);
    assert.ok(invalid instanceof UpstreamError);
    assert.equal(invalid.service, "jobs");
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
      if (url.pathname.endsWith("/runs/list"))
        return Response.json({ runs: [{ job_id: 7, run_id: 0 }] });
      assert.match(url.pathname, /start-conversation$/);
      return new Response(null, { status: 403 });
    }),
  ),
);
