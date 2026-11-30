import assert from "node:assert/strict";
import { test } from "node:test";
import { Cause, ConfigProvider, Effect, Exit, Layer, Redacted } from "effect";
import { HttpServerRequest } from "effect/http";
import { permissionDenied, unavailable, UpstreamError } from "../src/errors.js";
import { Lakebase } from "../src/lakebase.js";
import { pgPassword } from "../src/pg-credentials.js";
import { SavedViews } from "../src/saved-views.js";
import { Settings } from "../src/settings.js";
import { TripComments } from "../src/trip-comments.js";
import { Workspace } from "../src/workspace.js";

const endpoint = { status: { hosts: { host: "unused.invalid" } } };
const configured = {
  LAKEBASE_ENDPOINT: "projects/test/branches/main/endpoints/primary",
  PGUSER: "test",
  PGPASSWORD: "unused",
};
const databaseLayer = (
  request: typeof Workspace.Service.request,
  config: Record<string, string> = configured,
) =>
  Lakebase.layer.pipe(
    Layer.provide(
      Layer.succeed(Workspace, {
        requestEvents: () => Effect.die("Unexpected workspace event request"),
        accessToken: Effect.succeed(Redacted.make("unused")),
        request,
      }),
    ),
    Layer.provideMerge(Settings.layer),
    Layer.provide(
      Layer.succeed(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord(config),
      ),
    ),
  );

test("Lakebase lazily shares one scoped client across concurrent consumers", async () => {
  let discoveries = 0;
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      assert.equal(discoveries, 0);
      // Obtaining the SQL facade does not open a physical connection (pool min=0).
      const clients = yield* Effect.all(
        Array.from({ length: 4 }, () =>
          database("app")((sql) => Effect.succeed(sql)),
        ),
        { concurrency: "unbounded" },
      );
      assert.equal(discoveries, 1);
      assert.ok(clients.every((sql) => sql === clients[0]));
      assert.equal(
        yield* database("app")((sql) => Effect.succeed(sql)),
        clients[0],
      );
      assert.equal(discoveries, 1);
    }).pipe(
      Effect.provide(
        databaseLayer(() =>
          Effect.sync(() => {
            discoveries++;
            return endpoint;
          }).pipe(Effect.delay("10 millis")),
        ),
      ),
      Effect.scoped,
    ),
  );
});

const withViewer = (id: string, email?: string) =>
  Effect.provideService(
    HttpServerRequest.HttpServerRequest,
    HttpServerRequest.fromWeb(
      new Request("http://localhost/api", {
        headers: {
          "x-forwarded-user": id,
          "x-forwarded-access-token": `user-token-${id}`,
          ...(email ? { "x-forwarded-email": email } : {}),
        },
      }),
    ),
  );

test("hosted app pools use the service principal role and mint its database credential", async () => {
  const probe = permissionDenied("Credential exchange reached");
  const minted: string[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const result = yield* database("app")((sql) =>
        Effect.gen(function* () {
          assert.ok("config" in sql);
          assert.partialDeepStrictEqual(sql.config, { username: "app-id" });
          yield* sql`SELECT 1`.pipe(Effect.orDie);
        }),
      ).pipe(withViewer("viewer", "viewer@example.net"), Effect.flip);
      assert.equal(result, probe);
      assert.deepEqual(minted, ["/api/2.0/postgres/credentials"]);
    }).pipe(
      Effect.provide(
        databaseLayer(
          (path, _method, _body, token) => {
            assert.equal(token, undefined);
            if (path.endsWith("/credentials")) {
              minted.push(path);
              return Effect.fail(probe);
            }
            return Effect.succeed(endpoint);
          },
          {
            ...configured,
            DATABRICKS_APP_NAME: "hosted",
            DATABRICKS_CLIENT_ID: "app-id",
          },
        ),
      ),
      Effect.scoped,
    ),
  );
});

test("Lakebase isolates delegated roles, credentials and pool lifetimes", async () => {
  const calls: Array<[string | undefined, string]> = [];
  const probe = permissionDenied("Credential probe");
  const services = databaseLayer(
    (path, _method, _body, token) =>
      Effect.gen(function* () {
        if (!token) {
          const request = yield* Effect.serviceOption(
            HttpServerRequest.HttpServerRequest,
          );
          assert.equal(
            request._tag,
            "None",
            "the shared pool must not retain the opening request",
          );
        }
        calls.push([token && Redacted.value(token), path]);
        if (path.endsWith("/credentials")) return yield* probe;
        return endpoint;
      }),
    configured,
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const app = database("app");
      const asUser = database("user");
      const appClient = yield* app((sql) => Effect.succeed(sql)).pipe(
        withViewer("ignored", "ignored@example.net"),
      );
      assert.ok("config" in appClient);
      assert.partialDeepStrictEqual(appClient.config, {
        username: configured.PGUSER,
      });
      assert.equal(yield* app((sql) => Effect.succeed(sql)), appClient);
      assert.deepEqual(calls, [
        [undefined, `/api/2.0/postgres/${configured.LAKEBASE_ENDPOINT}`],
      ]);
      calls.length = 0;
      const ids = ["alice", "bob"];
      yield* Effect.forEach(
        ids,
        (id) =>
          asUser((sql) =>
            Effect.gen(function* () {
              assert.notEqual(sql, appClient);
              assert.ok("config" in sql);
              assert.partialDeepStrictEqual(sql.config, {
                username: `${id}@example.net`,
                maxConnections: 1,
              });
              // Trigger the pg driver's password callback on its acquisition fiber.
              yield* sql`SELECT 1`.pipe(Effect.orDie);
            }),
          ).pipe(
            withViewer(id, `${id}@example.net`),
            Effect.flip,
            Effect.tap((error) =>
              Effect.sync(() => assert.equal(error, probe)),
            ),
          ),
        { concurrency: "unbounded" },
      );
      for (const id of ids) {
        assert.deepEqual(
          calls
            .filter(([token]) => token === `user-token-${id}`)
            .map(([, path]) => path),
          [
            `/api/2.0/postgres/${configured.LAKEBASE_ENDPOINT}`,
            "/api/2.0/postgres/credentials",
          ],
        );
      }
      assert.equal(calls.length, 4);
      const denied = yield* asUser(() => Effect.die("Unexpected SQL")).pipe(
        withViewer("alice"),
        Effect.flip,
      );
      assert.equal(denied._tag, "PermissionDenied");
      assert.equal(calls.length, 4);
      const closedClient = yield* asUser((sql) => Effect.succeed(sql)).pipe(
        withViewer("alice", "alice@example.net"),
      );
      const closed = yield* Effect.exit(closedClient`SELECT 1`);
      assert.ok(Exit.isFailure(closed));
      assert.ok(Cause.hasInterruptsOnly(closed.cause));
      assert.equal(calls.length, 5, "closed pool must not mint credentials");
    }).pipe(Effect.provide(services), Effect.scoped),
  );
});

test("saved views and comments select their own Lakebase mode", async () => {
  for (const key of ["savedViews", "tripComments"]) {
    const modes: string[] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* (yield* SavedViews).list({}).pipe(Effect.ignore);
        yield* (yield* TripComments)
          .list({ tripId: "test-trip" })
          .pipe(Effect.ignore);
      }).pipe(
        Effect.provide(Layer.merge(SavedViews.layer, TripComments.layer)),
        Effect.provideService(Lakebase, (mode) => () => {
          modes.push(mode);
          return Effect.fail(permissionDenied("Probe"));
        }),
        Effect.provide(Settings.layer),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromEnvRecord({
            DATABRICKS_AUTH_MODES: JSON.stringify({ [key]: "user" }),
          }),
        ),
      ),
    );
    assert.deepEqual(
      modes,
      key === "savedViews" ? ["user", "app"] : ["app", "user"],
    );
  }
});

test("Lakebase retries discovery after an outage and shares the recovered client", async () => {
  let discoveries = 0;
  const diagnostic = unavailable("workspace", "Temporary discovery outage");
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const failed = yield* Effect.exit(database("app")(() => Effect.void));
      assert.ok(Exit.isFailure(failed));
      const error = Cause.findErrorOption(failed.cause);
      assert.ok(
        error._tag === "Some" && error.value._tag === "ServiceUnavailable",
      );
      assert.equal(error.value.cause, diagnostic);
      const client = yield* database("app")((sql) => Effect.succeed(sql));
      assert.equal(
        yield* database("app")((sql) => Effect.succeed(sql)),
        client,
      );
      assert.equal(discoveries, 2);
    }).pipe(
      Effect.provide(
        databaseLayer(() =>
          Effect.suspend(() => {
            discoveries++;
            return discoveries === 1
              ? Effect.fail(diagnostic)
              : Effect.succeed(endpoint);
          }),
        ),
      ),
      Effect.scoped,
    ),
  );
});

test("denied endpoint discovery reports a Lakebase permission error", async () => {
  const result = await Effect.runPromise(
    Effect.flatMap(Lakebase, (database) =>
      database("app")(() => Effect.void),
    ).pipe(
      Effect.result,
      Effect.provide(
        databaseLayer(() =>
          Effect.fail(
            new UpstreamError({
              service: "workspace",
              upstreamStatus: 403,
              message: "internal diagnostic",
            }),
          ),
        ),
      ),
      Effect.scoped,
    ),
  );
  assert.ok(
    result._tag === "Failure" && result.failure._tag === "PermissionDenied",
  );
  assert.match(result.failure.message, /access saved views and comments/);
});

test("interrupted discovery leaves Lakebase retryable", async () => {
  let discoveries = 0;
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const cancelled = yield* Effect.exit(database("app")(() => Effect.void));
      assert.ok(
        Exit.isFailure(cancelled) && Cause.hasInterruptsOnly(cancelled.cause),
      );
      yield* database("app")(() => Effect.void);
      assert.equal(discoveries, 2);
    }).pipe(
      Effect.provide(
        databaseLayer(() =>
          Effect.suspend(() => {
            discoveries++;
            return discoveries === 1
              ? Effect.interrupt
              : Effect.succeed(endpoint);
          }),
        ),
      ),
      Effect.scoped,
    ),
  );
});

for (const [name, operation] of [
  [
    "saved views",
    Effect.flatMap(SavedViews, (views) => views.list({})).pipe(
      Effect.provide(SavedViews.layer),
      Effect.asVoid,
    ),
  ],
  [
    "trip comments",
    Effect.flatMap(TripComments, (comments) =>
      comments.list({ tripId: "test-trip" }),
    ).pipe(Effect.provide(TripComments.layer), Effect.asVoid),
  ],
] as const) {
  test(`${name} can be constructed independently with unconfigured Lakebase`, async () => {
    const result = await Effect.runPromise(
      Effect.exit(operation).pipe(
        Effect.provide(
          databaseLayer(() => Effect.die("Unexpected discovery"), {}),
        ),
        Effect.scoped,
      ),
    );
    assert.ok(Exit.isFailure(result));
    const error = Cause.findErrorOption(result.cause);
    assert.ok(
      error._tag === "Some" && error.value._tag === "ServiceUnavailable",
    );
    assert.equal(error.value.service, "lakebase");
  });
}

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
        database("app")(() => Effect.failCause(compound)),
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
      Effect.provide(databaseLayer(() => Effect.succeed(endpoint))),
      Effect.scoped,
    ),
  );
});

for (const [name, operation] of [
  ["ordinary defects", Effect.die(new Error("Unexpected operation defect"))],
  ["interruption", Effect.interrupt],
] as const) {
  test(`Lakebase preserves ${name}`, async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* Lakebase;
        const original = yield* Effect.exit(operation);
        const actual = yield* Effect.exit(database("app")(() => operation));
        assert.ok(Exit.isFailure(original) && Exit.isFailure(actual));
        assert.deepEqual(actual.cause.reasons, original.cause.reasons);
      }).pipe(
        Effect.provide(databaseLayer(() => Effect.succeed(endpoint))),
        Effect.scoped,
      ),
    );
  });
}
