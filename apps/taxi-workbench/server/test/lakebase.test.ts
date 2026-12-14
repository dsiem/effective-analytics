import assert from "node:assert/strict";
import { test } from "node:test";
import { Cause, ConfigProvider, Effect, Exit, Layer, Redacted } from "effect";
import { unavailable, UpstreamError } from "../src/errors.js";
import { lakebaseLayer, Lakebase } from "../src/lakebase.js";
import { SavedFilters } from "../src/saved-filters.js";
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
  lakebaseLayer.pipe(
    Layer.provide(
      Layer.succeed(Workspace, {
        host: "https://workspace.invalid",
        principal: "app",
        requestEvents: () => Effect.die("Unexpected workspace event request"),
        accessToken: Effect.succeed(Redacted.make("unused")),
        request,
      }),
    ),
    Layer.provide(Settings.layer),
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
          database.use((sql) => Effect.succeed(sql)),
        ),
        { concurrency: "unbounded" },
      );
      assert.equal(discoveries, 1);
      assert.ok(clients.every((sql) => sql === clients[0]));
      assert.equal(
        yield* database.use((sql) => Effect.succeed(sql)),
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

test("Lakebase retries discovery after an outage and shares the recovered client", async () => {
  let discoveries = 0;
  const diagnostic = unavailable("workspace", "Temporary discovery outage");
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const failed = yield* Effect.exit(database.use(() => Effect.void));
      assert.ok(Exit.isFailure(failed));
      const error = Cause.findErrorOption(failed.cause);
      assert.ok(
        error._tag === "Some" && error.value._tag === "ServiceUnavailable",
      );
      assert.equal(error.value.cause, diagnostic);
      const client = yield* database.use((sql) => Effect.succeed(sql));
      assert.equal(yield* database.use((sql) => Effect.succeed(sql)), client);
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
      database.use(() => Effect.void),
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
  assert.match(result.failure.message, /access saved filters and comments/);
});

test("interrupted discovery leaves Lakebase retryable", async () => {
  let discoveries = 0;
  await Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* Lakebase;
      const cancelled = yield* Effect.exit(database.use(() => Effect.void));
      assert.ok(
        Exit.isFailure(cancelled) && Cause.hasInterruptsOnly(cancelled.cause),
      );
      yield* database.use(() => Effect.void);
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
    "saved filters",
    Effect.flatMap(SavedFilters, (savedFilters) => savedFilters.list({})).pipe(
      Effect.provide(SavedFilters.layer),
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

for (const [name, operation] of [
  ["ordinary defects", Effect.die(new Error("Unexpected operation defect"))],
  ["interruption", Effect.interrupt],
] as const) {
  test(`Lakebase preserves ${name}`, async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* Lakebase;
        const original = yield* Effect.exit(operation);
        const actual = yield* Effect.exit(database.use(() => operation));
        assert.ok(Exit.isFailure(original) && Exit.isFailure(actual));
        assert.deepEqual(actual.cause.reasons, original.cause.reasons);
      }).pipe(
        Effect.provide(databaseLayer(() => Effect.succeed(endpoint))),
        Effect.scoped,
      ),
    );
  });
}
