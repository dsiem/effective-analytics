import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpServerRequest } from "effect/http";
import { Lakebase } from "../src/index.js";
import { workspace } from "@effective-analytics/databricks-workspace";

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
  const list = Lakebase.method("list", { output: Schema.String });
  for (const url of [
    endpoint.replace("https:", "http:"),
    endpoint.replace(".com/", ".com.example.org/"),
    endpoint.replace("ep-test", "example.org@ep-test"),
    endpoint + "?redirect=evil",
    endpoint + "/public",
  ]) {
    assert.equal(
      (
        await Effect.runPromise(
          list.pipe(Effect.provide(Lakebase.layer(url)), Effect.flip),
        )
      )._tag,
      "ServiceUnavailable",
    );
  }
  assert.equal(
    (
      await Effect.runPromise(
        list.pipe(
          Effect.provide(Lakebase.layer(endpoint, { schema: "../private" })),
          Effect.flip,
        ),
      )
    )._tag,
    "ServiceUnavailable",
  );
  for (const method of [
    Lakebase.method("../tables", {
      parameter: "id",
      input: Schema.String,
      output: Schema.String,
    }),
    Lakebase.method("get", {
      parameter: "../id",
      input: Schema.String,
      output: Schema.String,
    }),
  ]) {
    const error = await Effect.runPromise(
      method.pipe(Effect.provide(Lakebase.layer(endpoint)), Effect.flip),
    );
    assert.equal(error._tag, "ServiceUnavailable");
  }
});

test("one declared operation encodes named arguments and reads each request's token at execution", async () => {
  const addComment = await Effect.runPromise(
    Lakebase.method("add_comment", {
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
    }).pipe(Effect.provide(Lakebase.layer(endpoint, { schema: "notes" }))),
  );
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
  const list = await Effect.runPromise(
    Lakebase.method("list_reviews", {
      output: Schema.Array(Schema.String),
    }).pipe(Effect.provide(Lakebase.layer(endpoint))),
  );
  let calls = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    calls++;
    const req = new Request(input, init);
    assert.deepEqual(await req.json(), {});
    const auth = req.headers.get("authorization");
    if (auth === "Bearer expired") return new Response(null, { status: 401 });
    if (auth === "Bearer denied") return new Response(null, { status: 403 });
    return Response.json({ secret: "upstream" });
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
  assert.equal((await failure("expired"))._tag, "PermissionDenied");
  assert.equal((await failure("denied"))._tag, "PermissionDenied");
  const error = await failure("viewer");
  assert.equal(error._tag, "UpstreamError");
  assert.doesNotMatch(JSON.stringify(error), /secret|upstream"/);
  assert.equal(calls, 3);
});

test("a delete method sends named fields by default and accepts an empty response", async () => {
  const remove = await Effect.runPromise(
    Lakebase.method("remove_note", {
      input: Schema.Struct({ id: Schema.String, version: Schema.Int }),
      output: Schema.Void,
    }).pipe(Effect.provide(Lakebase.layer(endpoint))),
  );
  const target = { id: "note-1", version: 3 };
  await Effect.runPromise(
    remove(target).pipe(
      asViewer("editor"),
      Effect.provideService(FetchHttpClient.Fetch, async (input, init) => {
        const request = new Request(input, init);
        assert.equal(request.url, endpoint + "/public/rpc/remove_note");
        assert.deepEqual(await request.json(), target);
        return new Response(null, { status: 204 });
      }),
    ),
  );
});

test("a named SQL argument accepts a domain value with its own wire codec", async () => {
  const count = await Effect.runPromise(
    Lakebase.method("note_count", {
      parameter: "target",
      input: Schema.FiniteFromString,
      output: Schema.FiniteFromString,
    }).pipe(Effect.provide(Lakebase.layer(endpoint))),
  );
  const result = await Effect.runPromise(
    count(7).pipe(
      asViewer("reader"),
      Effect.provideService(FetchHttpClient.Fetch, async (input, init) => {
        const request = new Request(input, init);
        assert.equal(request.url, endpoint + "/public/rpc/note_count");
        assert.deepEqual(await request.json(), { target: "7" });
        return Response.json("3");
      }),
    ),
  );
  assert.equal(result, 3);
});
test("one declaration binds to separate schemas and preserves each method's input and output", async () => {
  const notes = Effect.all({
    list: Lakebase.method("list_notes", {
      output: Schema.Array(Schema.String),
    }),
    read: Lakebase.method("read_note", {
      input: Schema.FiniteFromString,
      parameter: "note_id",
      output: Schema.Struct({ title: Schema.String }),
    }),
  });
  const bind = (schema: string) =>
    notes.pipe(Effect.provide(Lakebase.layer(endpoint, { schema })));
  const [orders, returns] = await Effect.runPromise(
    Effect.all([bind("orders"), bind("returns")]),
  );
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = request.url.slice(endpoint.length);
    if (path === "/orders/rpc/list_notes") {
      assert.deepEqual(await request.json(), {});
      return Response.json(["Order"]);
    }
    assert.deepEqual(await request.json(), { note_id: "8" });
    if (path === "/orders/rpc/read_note")
      return Response.json({ title: "Order" });
    assert.equal(path, "/returns/rpc/read_note");
    return Response.json({ title: "Return" });
  };
  const result = await Effect.runPromise(
    Effect.all([orders.list(), orders.read(8), returns.read(8)]).pipe(
      asViewer("reader"),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    ),
  );
  assert.deepEqual(result, [
    ["Order"],
    { title: "Order" },
    { title: "Return" },
  ]);
});
