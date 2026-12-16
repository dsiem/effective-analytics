import assert from "node:assert/strict";
import { test } from "node:test";
import { Cause, Effect, Exit, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { pgPassword, restoreCredentialFailure } from "../src/pg-credentials.js";
import {
  LakebaseSql,
  type LakebaseSqlOptions,
  type LakebaseActor,
  withActor,
} from "../src/postgres.js";
import {
  unavailable,
  Workspace,
  workspace,
} from "@effective-analytics/databricks-workspace";

test("Lakebase restores credential failures and preserves mixed causes", async () => {
  const credentialError = unavailable("lakebase", "Credential refresh failed");
  const sqlError = unavailable("lakebase", "SQL operation failed");
  const defect = new Error("Unexpected operation defect");
  const bridged = await Effect.runPromiseExit(
    pgPassword(Effect.fail(credentialError)),
  );
  assert.ok(Exit.isFailure(bridged));
  const compound = Cause.combine(
    bridged.cause,
    Cause.combine(
      Cause.fail(sqlError),
      Cause.combine(Cause.die(defect), Cause.interrupt(42)),
    ),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* LakebaseSql;
      const failed = yield* Effect.exit(
        database.use(() => Effect.failCause(compound)),
      );
      assert.ok(Exit.isFailure(failed));
      assert.equal(failed.cause.reasons.length, 4);
      assert.deepEqual(
        failed.cause.reasons
          .filter(Cause.isFailReason)
          .map((reason) => reason.error),
        [credentialError, sqlError],
      );
      assert.ok(
        failed.cause.reasons.some(
          (reason) => Cause.isDieReason(reason) && reason.defect === defect,
        ),
      );
      assert.deepEqual(Cause.interruptors(failed.cause), new Set([42]));
    }).pipe(
      Effect.provide(
        LakebaseSql.layer({
          host: "test.invalid",
          username: "test",
          password: Redacted.make("unused"),
        }).pipe(
          Layer.provide(
            Layer.mock(Workspace, {
              host: "https://test.invalid",
              principal: "app",
              accessToken: Effect.succeed(Redacted.make("unused")),
            }),
          ),
        ),
      ),
      Effect.scoped,
    ),
  );
});

test("the credential adapter preserves every reason in a mixed cause", async () => {
  const credentialError = unavailable("lakebase", "Credential failure");
  const bridged = await Effect.runPromiseExit(
    pgPassword(Effect.fail(credentialError)),
  );
  assert.ok(Exit.isFailure(bridged));
  const defect = new Error("unexpected defect");
  const compound = Cause.combine(
    bridged.cause,
    Cause.combine(Cause.die(defect), Cause.interrupt(42)),
  );
  const exit = await Effect.runPromiseExit(
    restoreCredentialFailure(Effect.failCause(compound)),
  );
  assert.ok(Exit.isFailure(exit));
  assert.equal(exit.cause.reasons.length, 3);
  assert.ok(
    exit.cause.reasons.some(
      (reason) =>
        Cause.isFailReason(reason) && reason.error === credentialError,
    ),
  );
  assert.ok(
    exit.cause.reasons.some(
      (reason) => Cause.isDieReason(reason) && reason.defect === defect,
    ),
  );
  assert.deepEqual(Cause.interruptors(exit.cause), new Set([42]));
});

test("Lakebase requires an endpoint or a host with a password before discovery", async () => {
  const invalid: LakebaseSqlOptions[] = [
    // @ts-expect-error A static host also requires a password.
    { username: "test", host: "db.invalid" },
    { username: "test", host: "db.invalid", password: Redacted.make("") },
    { username: "test", host: "db.invalid", endpoint: " " },
    // @ts-expect-error A password alone cannot identify a server.
    { username: "test", password: Redacted.make("unused") },
  ];
  for (const options of invalid) {
    const error = await Effect.runPromise(
      LakebaseSql.use((db) => db.use(() => Effect.void)).pipe(
        Effect.flip,
        Effect.provide(
          LakebaseSql.layer(options).pipe(
            Layer.provide(
              Layer.mock(Workspace, {
                principal: "app",
                host: "https://workspace.invalid",
                request: () => Effect.die("Unexpected workspace request"),
              }),
            ),
          ),
        ),
      ),
    );
    assert.equal(error._tag, "ServiceUnavailable");
    assert.equal(error.service, "lakebase");
    assert.match(error.message, /host and password/);
  }
});

test("a blank host uses the configured endpoint for discovery", async () => {
  const requests: string[] = [];
  await Effect.runPromise(
    LakebaseSql.use((db) => db.use(() => Effect.void)).pipe(
      Effect.provide(
        LakebaseSql.layer({
          username: "test",
          host: "  ",
          endpoint: " projects/test/branches/main/endpoints/primary ",
          password: Redacted.make("unused"),
        }).pipe(
          Layer.provide(
            Layer.mock(Workspace, {
              principal: "app",
              host: "https://workspace.invalid",
              request: (path) => {
                requests.push(path);
                return Effect.succeed({
                  status: { hosts: { host: "db.invalid" } },
                });
              },
            }),
          ),
        ),
      ),
    ),
  );
  assert.deepEqual(requests, [
    "/api/2.0/postgres/projects/test/branches/main/endpoints/primary",
  ]);
});

test("the shared Lakebase pool rejects viewer credentials", async () => {
  const calls: string[] = [];
  const error = await Effect.runPromise(
    LakebaseSql.use((db) => db.use(() => Effect.void)).pipe(
      Effect.provide(
        LakebaseSql.layer({ username: "svc", endpoint: "test" }).pipe(
          Layer.provide(
            workspace("https://workspace.example").asUser({
              "x-forwarded-user": "a",
              "x-forwarded-access-token": "alice",
            }),
          ),
        ),
      ),
      Effect.provideService(FetchHttpClient.Fetch, async (input) => {
        calls.push(new Request(input).url);
        return new Response();
      }),
      Effect.flip,
    ),
  );
  assert.equal(error._tag, "PermissionDenied");
  assert.deepEqual(calls, []);
});

const appWorkspace = Layer.mock(Workspace, {
  principal: "app",
  host: "https://workspace.invalid",
  request: () => Effect.die("Unexpected workspace request"),
});

test("the native driver receives pool defaults and per-layer overrides", async () => {
  const configFor = (pool: NonNullable<LakebaseSqlOptions["pool"]>) =>
    Effect.runPromise(
      LakebaseSql.use((db) =>
        db.use((sql) => {
          assert.ok("config" in sql);
          return Effect.succeed(sql.config);
        }),
      ).pipe(
        Effect.provide(
          LakebaseSql.layer({
            username: "test",
            host: "db.invalid",
            password: Redacted.make("unused"),
            pool,
          }).pipe(Layer.provide(appWorkspace)),
        ),
      ),
    );
  const defaults = {
    ssl: true,
    minConnections: 0,
    maxConnections: 4,
    connectTimeout: 15_000,
    acquireTimeout: 20_000,
    idleTimeout: 30_000,
    connectionTTL: 2_700_000,
    startupParameters: { statement_timeout: "15000" },
  };
  assert.partialDeepStrictEqual(await configFor({}), defaults);
  assert.partialDeepStrictEqual(await configFor({ maxConnections: 1 }), {
    ...defaults,
    maxConnections: 1,
  });
  assert.partialDeepStrictEqual(
    await configFor({
      maxConnections: 2,
      connectTimeoutMs: 1000,
      acquireTimeoutMs: 2000,
      idleTimeoutMs: 3000,
      connectionTtlMs: 4000,
      statementTimeoutMs: 5000,
    }),
    {
      ssl: true,
      minConnections: 0,
      maxConnections: 2,
      connectTimeout: 1000,
      acquireTimeout: 2000,
      idleTimeout: 3000,
      connectionTTL: 4000,
      startupParameters: { statement_timeout: "5000" },
    },
  );
});

test("invalid pool limits identify the option before discovery", async () => {
  for (const pool of [
    { maxConnections: 0 },
    { maxConnections: 1.5 },
    { connectTimeoutMs: -1 },
    { acquireTimeoutMs: NaN },
    { idleTimeoutMs: Infinity },
    { connectionTtlMs: 2_147_483_648 },
    { statementTimeoutMs: 0 },
  ]) {
    const error = await Effect.runPromise(
      LakebaseSql.use((db) => db.use(() => Effect.void)).pipe(
        Effect.flip,
        Effect.provide(
          LakebaseSql.layer({ username: "test", endpoint: "test", pool }).pipe(
            Layer.provide(appWorkspace),
          ),
        ),
      ),
    );
    assert.equal(error._tag, "ServiceUnavailable");
    assert.equal(error.service, "lakebase");
    assert.ok(error.message.includes(`pool.${Object.keys(pool)[0]}`));
  }
});

test("every native password refresh uses the pool's app workspace under a viewer", async () => {
  const tokens: string[] = [];
  const owner = workspace("https://workspace.example");
  await Effect.runPromise(
    LakebaseSql.use((db) =>
      db.use((sql) =>
        Effect.gen(function* () {
          assert.ok("config" in sql);
          const password = (
            sql.config as { password: Effect.Effect<Redacted.Redacted<string>> }
          ).password;
          assert.ok(Effect.isEffect(password));
          yield* password;
          yield* password;
        }),
      ),
    ).pipe(
      Effect.provide(
        Layer.merge(
          owner.asUser({
            "x-forwarded-user": "viewer",
            "x-forwarded-access-token": "viewer-token",
          }),
          LakebaseSql.layer({
            username: "test",
            endpoint: "test",
            host: "db.invalid",
          }).pipe(
            Layer.provide(owner.asApp({ token: Redacted.make("app-token") })),
          ),
        ),
      ),
      Effect.provideService(FetchHttpClient.Fetch, async (input, init) => {
        const request = new Request(input, init);
        assert.equal(
          new URL(request.url).pathname,
          "/api/2.0/postgres/credentials",
        );
        tokens.push(request.headers.get("authorization") ?? "");
        return Response.json({ token: "synthetic" });
      }),
    ),
  );
  assert.deepEqual(tokens, ["Bearer app-token", "Bearer app-token"]);
});

test("invalid actor or workspace IDs fail before checking out the client", async () => {
  for (const id of ["", " alice", "bob\n", "a'b", "a".repeat(129), undefined]) {
    for (const actor of [
      { workspaceId: "test", actorId: id },
      { workspaceId: id, actorId: "alice" },
    ]) {
      const error = await Effect.runPromise(
        withActor(
          actor as LakebaseActor,
          Effect.die("unexpected domain operation"),
        ).pipe(
          Effect.provideService(LakebaseSql, {
            use: () => Effect.die("unexpected checkout"),
          }),
          Effect.flip,
        ),
      );
      assert.equal(error._tag, "ActorTransactionError");
      assert.equal(error.reason, "InvalidIdentity");
    }
  }
});
