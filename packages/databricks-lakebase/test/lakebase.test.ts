import assert from "node:assert/strict";
import { test } from "node:test";
import { Cause, Effect, Exit, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { unavailable } from "@effective-analytics/service-contracts/errors";
import { pgPassword, restoreCredentialFailure } from "../src/pg-credentials.js";
import { Lakebase, type LakebaseOptions } from "../src/postgres.js";
import {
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
      const database = yield* Lakebase;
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
        Lakebase.layer({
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
  const invalid: LakebaseOptions[] = [
    // @ts-expect-error A static host also requires a password.
    { username: "test", host: "db.invalid" },
    { username: "test", host: "db.invalid", password: Redacted.make("") },
    { username: "test", host: "db.invalid", endpoint: " " },
    // @ts-expect-error A password alone cannot identify a server.
    { username: "test", password: Redacted.make("unused") },
  ];
  for (const options of invalid) {
    const error = await Effect.runPromise(
      Lakebase.use((db) => db.use(() => Effect.void)).pipe(
        Effect.flip,
        Effect.provide(
          Lakebase.layer(options).pipe(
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
    Lakebase.use((db) => db.use(() => Effect.void)).pipe(
      Effect.provide(
        Lakebase.layer({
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
    Lakebase.use((db) => db.use(() => Effect.void)).pipe(
      Effect.provide(
        Lakebase.layer({ username: "svc", endpoint: "test" }).pipe(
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
