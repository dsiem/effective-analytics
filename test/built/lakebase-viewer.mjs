import assert from "node:assert/strict";
import { Lakebase } from "@effective-analytics/databricks-lakebase";
import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";

const endpoint =
  "https://ep-test.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres";
const who = await Effect.runPromise(
  Lakebase.method("who", { output: Schema.String }).pipe(
    Effect.provide(Lakebase.layer(endpoint)),
  ),
);
const calls = [];
const run = (viewer) =>
  who().pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request("https://app.example", {
          headers: viewer
            ? { "x-forwarded-user": viewer, "x-forwarded-access-token": viewer }
            : {},
        }),
      ),
    ),
    Effect.provideService(FetchHttpClient.Fetch, async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.url, endpoint + "/public/rpc/who");
      const token = request.headers.get("authorization");
      calls.push(token);
      return Response.json(token === "Bearer a" ? "Alice" : "Bob");
    }),
  );
assert.deepEqual(
  await Effect.runPromise(
    Effect.all([run("a"), run("b")], { concurrency: "unbounded" }),
  ),
  ["Alice", "Bob"],
);
assert.equal(
  (await Effect.runPromise(Effect.flip(run())))._tag,
  "PermissionDenied",
);
assert.deepEqual(
  calls.sort((a, b) => a.localeCompare(b)),
  ["Bearer a", "Bearer b"],
);
