import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  forwardedUserId,
  workspace,
  Workspace,
  viewerRequest,
} from "../src/index.js";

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

test("identity-only reads require one proxy ID and never inspect delegation", async () => {
  const headers = {
    "x-forwarded-user": "alice",
    get "x-forwarded-access-token"(): string {
      throw new Error("Identity-only read touched the token");
    },
  };
  const id = forwardedUserId(headers);
  headers["x-forwarded-user"] = "bob";
  assert.equal(await Effect.runPromise(id), "alice");
  for (const invalid of [undefined, "", " ", "a,b", "a\nb", "a\0b", ["a"]]) {
    const failure = await Effect.runPromise(
      Effect.flip(forwardedUserId({ "x-forwarded-user": invalid })),
    );
    assert.equal(failure._tag, "PermissionDenied");
  }
});

test("withViewer binds the ID and workspace to one snapshot and restores the app", async () => {
  const identity = workspace(host);
  const headers = {
    "x-forwarded-user": "alice",
    "x-forwarded-access-token": "first",
  };
  const alice = identity.withViewer(headers);
  headers["x-forwarded-user"] = "bob";
  headers["x-forwarded-access-token"] = "second";
  const bob = identity.withViewer(headers);
  const read = (userId: string) =>
    Effect.gen(function* () {
      const current = yield* Workspace;
      assert.equal(current.principal, `user:${userId}`);
      return [userId, Redacted.value(yield* current.accessToken)];
    });
  await Effect.runPromise(
    Effect.gen(function* () {
      const app = yield* Workspace;
      const users = yield* Effect.all([alice(read), bob(read)], {
        concurrency: "unbounded",
      });
      assert.deepEqual(users, [
        ["alice", "first"],
        ["bob", "second"],
      ]);
      assert.equal(yield* Workspace, app);
      const escaped = yield* alice(() => Workspace);
      const denied = yield* Effect.flip(escaped.accessToken);
      assert.equal(denied._tag, "PermissionDenied");
    }).pipe(Effect.provide(identity.asApp({ token: Redacted.make("app") }))),
  );
});

test("withViewer rejects invalid delegation before invoking the operation", async () => {
  const identity = workspace(host);
  for (const [user, token] of [
    ["alice", undefined],
    ["alice", ""],
    ["alice", "sensitive,second"],
    ["alice", ["sensitive"]],
    ["alice,bob", "sensitive"],
    [undefined, "sensitive"],
  ] as const) {
    const asViewer = identity.withViewer({
      "x-forwarded-user": user,
      "x-forwarded-access-token": token,
    });
    const error = await Effect.runPromise(
      asViewer((): Effect.Effect<void> =>
        assert.fail("operation ran without delegation"),
      ).pipe(
        Effect.flip,
        Effect.provide(identity.asApp({ token: Redacted.make("app") })),
      ),
    );
    assert.equal(error._tag, "PermissionDenied");
    assert.doesNotMatch(JSON.stringify(error), /sensitive/);
  }
});
