import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { ConfigProvider, Effect, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { CurrentViewer } from "../src/current-user.js";
import { unavailable } from "../src/errors.js";
import { Settings } from "../src/settings.js";
import { workspaceLayer, Workspace } from "../src/workspace.js";

const resolver = (
  config: Record<string, string> = {},
  profile: unknown = {
    displayName: "Local Developer",
    userName: "local@example.com",
  },
  failedLookups = 0,
) =>
  Effect.gen(function* () {
    const paths: string[] = [];
    const viewer = yield* CurrentViewer.pipe(
      Effect.provide(CurrentViewer.layer),
      Effect.provideService(Workspace, {
        host: "https://workspace.invalid",
        principal: "app",
        accessToken: Effect.succeed(Redacted.make("unused")),
        requestEvents: () => Effect.die("Unexpected workspace event request"),
        request: (path) =>
          Effect.suspend(() => {
            paths.push(path);
            return paths.length <= failedLookups
              ? Effect.fail(unavailable("workspace", "Unavailable"))
              : Effect.succeed(profile);
          }),
      }),
      Effect.provide(Settings.layer),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord(config),
      ),
    );
    return { ...viewer, paths };
  });

test("saved filters use a stable local ID and keep proxy names separate from ownership", () =>
  Effect.gen(function* () {
    const { savedFilterViewer: resolve, paths } = yield* resolver(
      { DATABRICKS_HOST: "https://workspace.example" },
      {
        id: "42",
        displayName: "Avery",
        userName: "avery@example.com",
      },
    );
    assert.deepEqual(yield* resolve({}), {
      id: "local:42",
      author: { name: "Avery", email: "avery@example.com" },
    });
    assert.deepEqual(
      yield* resolve({ "x-forwarded-email": "avery@example.com" }),
      null,
    );
    assert.deepEqual(paths, ["/api/2.0/preview/scim/v2/Me"]);
  }).pipe(Effect.runPromise));

test("proxy identity takes priority over workspace credentials and stays per request", () =>
  Effect.gen(function* () {
    const { profile: resolve, paths } = yield* resolver({
      DATABRICKS_HOST: "https://workspace.example",
    });
    assert.deepEqual(
      yield* resolve({
        "x-forwarded-preferred-username": "  Avery Morgan  ",
        "x-forwarded-email": "avery@example.com",
        "x-forwarded-user": "opaque-id",
        "x-forwarded-access-token": "private-token",
      }),
      { name: "Avery Morgan", email: "avery@example.com" },
    );
    assert.deepEqual(
      yield* resolve({
        "x-forwarded-preferred-username": "Sam Rivera",
        "x-forwarded-email": "sam@example.com",
      }),
      { name: "Sam Rivera", email: "sam@example.com" },
    );
    assert.deepEqual(paths, []);
  }).pipe(Effect.runPromise));

test("proxy email is the display fallback, without exposing opaque user IDs", () =>
  Effect.gen(function* () {
    const { profile: resolve, paths } = yield* resolver({
      DATABRICKS_HOST: "https://workspace.example",
    });
    assert.deepEqual(
      yield* resolve({
        "x-forwarded-preferred-username": " ",
        "x-forwarded-email": "avery@example.com",
      }),
      { name: "avery@example.com", email: "avery@example.com" },
    );
    assert.deepEqual(
      yield* resolve({
        "x-forwarded-preferred-username": "Avery Morgan",
      }),
      { name: "Avery Morgan", email: null },
    );
    assert.equal(yield* resolve({ "x-forwarded-user": "opaque-id" }), null);
    assert.deepEqual(paths, []);
  }).pipe(Effect.runPromise));

test("local development uses the workspace display name and caches only the local profile", () =>
  Effect.gen(function* () {
    const { profile: resolve, paths } = yield* resolver({
      DATABRICKS_HOST: "https://workspace.example",
    });
    const expected = { name: "Local Developer", email: "local@example.com" };
    assert.deepEqual(yield* resolve({}), expected);
    assert.deepEqual(yield* resolve({}), expected);
    assert.deepEqual(
      yield* resolve({
        "x-forwarded-preferred-username": "Different viewer",
      }),
      { name: "Different viewer", email: null },
    );
    assert.deepEqual(paths, ["/api/2.0/preview/scim/v2/Me"]);
  }).pipe(Effect.runPromise));

test("the local profile lookup can recover immediately after a failure", () =>
  Effect.gen(function* () {
    const { profile: resolve, paths } = yield* resolver(
      { DATABRICKS_HOST: "https://workspace.example" },
      undefined,
      1,
    );
    assert.equal(yield* resolve({}), null);
    const expected = { name: "Local Developer", email: "local@example.com" };
    assert.deepEqual(yield* resolve({}), expected);
    assert.deepEqual(yield* resolve({}), expected);
    assert.equal(paths.length, 2);
  }).pipe(Effect.runPromise));

test("workspace username is used when the local profile has no display name", () =>
  Effect.gen(function* () {
    const { profile: resolve } = yield* resolver(
      { DATABRICKS_HOST: "https://workspace.example" },
      { userName: "local@example.com" },
    );
    assert.deepEqual(yield* resolve({}), {
      name: "local@example.com",
      email: "local@example.com",
    });
  }).pipe(Effect.runPromise));

for (const config of [
  {},
  {
    DATABRICKS_HOST: "https://workspace.example",
    DATABRICKS_CLIENT_ID: "app-principal",
  },
]) {
  test(`missing viewer identity never displays the app principal (${config.DATABRICKS_CLIENT_ID ?? "unconfigured"})`, () =>
    Effect.gen(function* () {
      const { profile: resolve, paths } = yield* resolver(config);
      assert.equal(yield* resolve({}), null);
      assert.deepEqual(paths, []);
    }).pipe(Effect.runPromise));
}

for (const [description, profile, failedLookups] of [
  ["invalid profile", { applicationId: "service-principal" }, 0],
  ["unavailable workspace", null, 1],
] as const) {
  test(`optional profile lookup tolerates ${description}`, () =>
    Effect.gen(function* () {
      const { profile: resolve } = yield* resolver(
        { DATABRICKS_HOST: "https://workspace.example" },
        profile,
        failedLookups,
      );
      assert.equal(yield* resolve({}), null);
    }).pipe(Effect.runPromise));
}

test("local viewer retries a failed CLI lookup immediately and reuses the recovered token", async (t) => {
  const bin = await mkdtemp(join(tmpdir(), "viewer-cli-"));
  t.after(() => rm(bin, { recursive: true, force: true }));
  await writeFile(
    join(bin, "databricks"),
    `#!/bin/sh
calls="$0.calls"
echo called >> "$calls"
[ "$(wc -l < "$calls")" -gt 1 ] || exit 1
echo '{"access_token":"recovered"}'
`,
    { mode: 0o700 },
  );
  const path = process.env.PATH;
  t.after(() => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  });
  process.env.PATH = [bin, path].join(delimiter);

  await Effect.runPromise(
    Effect.gen(function* () {
      const { profile: resolve } = yield* CurrentViewer;
      assert.equal(yield* resolve({}), null);
      assert.deepEqual(yield* resolve({}), {
        name: "local@example.com",
        email: "local@example.com",
      });
      const token = yield* (yield* Workspace).accessToken;
      assert.equal(Redacted.value(token), "recovered");
    }).pipe(
      Effect.provide(CurrentViewer.layer),
      Effect.provide(workspaceLayer),
      Effect.provide(Settings.layer),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord({
          DATABRICKS_HOST: "https://workspace.example",
        }),
      ),
      Effect.provideService(FetchHttpClient.Fetch, async () =>
        Response.json({ userName: "local@example.com" }),
      ),
    ),
  );
  assert.equal(
    await readFile(join(bin, "databricks.calls"), "utf8"),
    "called\ncalled\n",
  );
});
