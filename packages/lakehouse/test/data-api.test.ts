import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import * as DataApi from "../src/data-api.js";
import { workspace } from "../src/workspace.js";

const endpoint =
  "https://ep-test.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres";
const asViewer = (token?: string) =>
  Effect.provideService(
    HttpServerRequest.HttpServerRequest,
    HttpServerRequest.fromWeb(
      new Request("https://app.test", {
        headers: token
          ? {
              "x-forwarded-user": "same-viewer",
              "x-forwarded-access-token": token,
            }
          : {},
      }),
    ),
  );

test("only configured Lakebase endpoints, schemas and function names are accepted", async () => {
  for (const url of [
    endpoint.replace("https:", "http:"),
    endpoint.replace(".com/", ".com.example.org/"),
    endpoint.replace("ep-test", "example.org@ep-test"),
    endpoint + "?redirect=evil",
    endpoint + "/public",
  ]) {
    assert.equal(
      (await Effect.runPromise(Effect.flip(DataApi.connect(url))))._tag,
      "ServiceUnavailable",
    );
  }
  assert.equal(
    (
      await Effect.runPromise(
        Effect.flip(DataApi.connect(endpoint, { schema: "../private" })),
      )
    )._tag,
    "ServiceUnavailable",
  );
  const api = await Effect.runPromise(DataApi.connect(endpoint));
  const invalid = api.rpc("../tables", { output: Schema.String });
  assert.equal(
    (await Effect.runPromise(invalid().pipe(asViewer(), Effect.flip)))._tag,
    "ServiceUnavailable",
  );
});

test("one declared operation encodes named arguments and reads each request's token at execution", async () => {
  const db = await Effect.runPromise(
    DataApi.connect(endpoint, { schema: "notes" }),
  );
  const addComment = db.rpc("add_comment", {
    input: Schema.Struct({
      id: Schema.String,
      recordId: Schema.String,
      body: Schema.NonEmptyString,
    }).pipe(
      Schema.encodeKeys({
        id: "comment_id",
        recordId: "target",
        body: "message",
      }),
    ),
    output: Schema.Struct({ author: Schema.String }),
  });
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    assert.equal(req.url, endpoint + "/notes/rpc/add_comment");
    assert.equal(req.credentials, "omit");
    assert.equal(req.redirect, "error");
    assert.deepEqual(await req.json(), {
      comment_id: "1",
      target: "trip-7",
      message: "Review",
    });
    const auth = req.headers.get("authorization")!;
    calls.push(auth);
    return Response.json({ author: auth === "Bearer a" ? "Alice" : "Bob" });
  };
  const submit = addComment({ id: "1", recordId: "trip-7", body: "Review" });
  const result = await Effect.runPromise(
    Effect.all([submit.pipe(asViewer("a")), submit.pipe(asViewer("b"))], {
      concurrency: "unbounded",
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
  );
  assert.deepEqual(
    result.map((row) => row.author),
    ["Alice", "Bob"],
  );
  assert.deepEqual(calls.sort(), ["Bearer a", "Bearer b"]);
  const invalid = addComment({ id: "1", recordId: "trip-7", body: "" });
  const error = await Effect.runPromise(
    invalid.pipe(
      asViewer("a"),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.flip,
    ),
  );
  assert.equal(error._tag, "InvalidRequest");
  assert.equal(calls.length, 2);
});

test("no-argument functions fail closed and never retry a malformed response", async () => {
  const db = await Effect.runPromise(DataApi.connect(endpoint));
  const list = db.rpc("list_reviews", { output: Schema.Array(Schema.String) });
  let calls = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls++;
    const req = new Request(input, init);
    assert.deepEqual(await req.json(), {});
    return req.headers.get("authorization") === "Bearer denied"
      ? new Response(null, { status: 401 })
      : Response.json({ secret: "upstream" });
  };
  const failure = (token?: string) =>
    Effect.runPromise(
      list().pipe(
        asViewer(token),
        Effect.provide(
          workspace("https://workspace.example").asApp({
            token: Redacted.make("app"),
          }),
        ),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.flip,
      ),
    );
  assert.equal((await failure())._tag, "PermissionDenied");
  assert.equal(calls, 0);
  assert.equal((await failure("denied"))._tag, "PermissionDenied");
  const error = await failure("viewer");
  assert.equal(error._tag, "UpstreamError");
  assert.doesNotMatch(JSON.stringify(error), /secret|upstream"/);
  assert.equal(calls, 2);
});
