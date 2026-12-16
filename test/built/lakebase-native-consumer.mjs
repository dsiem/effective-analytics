import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PgClient } from "@effect/sql-pg";
import {
  actorMethod,
  LakebaseSql,
  withActor,
} from "@effective-analytics/databricks-lakebase/postgres";
import {
  permissionDenied,
  Workspace,
} from "@effective-analytics/databricks-workspace";
import { Cause, Effect, Exit, Fiber, Layer, Redacted, Schedule } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";

const connection = {
  host: "127.0.0.1",
  port: Number(process.env.FIXTURE_PORT),
  database: "postgres",
};
const token = randomBytes(24).toString("hex");
const denied = permissionDenied("Synthetic credential failure");
let refreshes = 0;
let rejectRefresh = false;
const pool = LakebaseSql.layer({
  ...connection,
  username: "reader",
  endpoint: "fixture",
  pool: { maxConnections: 1 },
}).pipe(
  Layer.provide(
    Layer.mock(Workspace, {
      principal: "app",
      request: (path) =>
        Effect.suspend(() => {
          assert.equal(path, "/api/2.0/postgres/credentials");
          refreshes++;
          return rejectRefresh
            ? Effect.fail(denied)
            : Effect.succeed({ token });
        }),
    }),
  ),
);

const alice = { workspaceId: "one", actorId: "alice" };
const bob = { workspaceId: "one", actorId: "bob" };
const visible = actorMethod("public", "visible");
const pause = actorMethod("public", "pause");
const setup = (admin) =>
  Effect.gen(function* () {
    // The generated hex password is the only interpolation in this DDL.
    yield* admin.unsafe(`CREATE ROLE reader LOGIN PASSWORD '${token}'`);
    yield* admin`CREATE TABLE notes (workspace text, actor text, body text)`;
    yield* admin`INSERT INTO notes VALUES ('one','alice','A'), ('one','bob','B'), ('two','alice','other')`;
    yield* admin`ALTER TABLE notes ENABLE ROW LEVEL SECURITY`;
    yield* admin`CREATE POLICY own_notes ON notes TO reader USING (
    workspace = nullif(current_setting('ea.workspace_id', true), '')
    AND actor = nullif(current_setting('ea.actor_id', true), ''))`;
    yield* admin`GRANT SELECT ON notes TO reader`;
    yield* admin`CREATE FUNCTION visible() RETURNS TABLE(pid int, body text)
    LANGUAGE sql AS $$ SELECT pg_backend_pid(), body FROM notes $$`;
    yield* admin`CREATE FUNCTION pause() RETURNS void LANGUAGE sql AS $$ SELECT pg_sleep(30) $$`;
  });

const exercise = (admin) =>
  Effect.gen(function* () {
    const db = yield* LakebaseSql;
    const unbound = db.use(
      (sql) => sql`SELECT pg_backend_pid() AS pid, current_user AS role,
    nullif(current_setting('ea.workspace_id', true), '') AS workspace,
    nullif(current_setting('ea.actor_id', true), '') AS actor,
    (SELECT count(*)::int FROM notes) AS n`,
    );
    const [{ pid }] = yield* unbound;
    const clean = (expected) =>
      Effect.gen(function* () {
        assert.deepEqual(yield* unbound, [
          { pid: expected, role: "reader", workspace: null, actor: null, n: 0 },
        ]);
      });
    const check = (actor, expected = pid) =>
      Effect.gen(function* () {
        assert.deepEqual(yield* visible(), [
          { pid: expected, body: actor === alice ? "A" : "B" },
        ]);
      });
    const read = (actor, expected) => withActor(actor, check(actor, expected));
    yield* clean(pid);
    yield* read(alice);
    yield* clean(pid);
    yield* read(bob);
    const failed = yield* Effect.flip(
      withActor(alice, Effect.andThen(check(alice), Effect.fail("rollback"))),
    );
    assert.equal(failed, "rollback");
    yield* clean(pid);
    yield* read(bob);

    // Interrupt a real in-flight statement after the server confirms it is sleeping.
    const fiber = yield* Effect.forkChild(
      withActor(alice, Effect.andThen(check(alice), pause())),
    );
    yield* admin`SELECT wait_event FROM pg_stat_activity WHERE pid = ${pid}`.pipe(
      Effect.repeat({
        while: (rows) => rows[0]?.wait_event !== "PgSleep",
        schedule: Schedule.spaced("10 millis"),
        times: 300,
      }),
      Effect.tap((rows) =>
        Effect.sync(() => assert.equal(rows[0]?.wait_event, "PgSleep")),
      ),
    );
    // Queue both identities and requests without context behind the pinned session.
    const waiting = yield* Effect.forkChild(
      Effect.all(
        Array.from({ length: 20 }, (_, i) =>
          i % 5 === 0 ? clean(pid) : read(i % 2 ? bob : alice),
        ),
        { concurrency: "unbounded" },
      ),
    );
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(fiber);
    const interrupted = yield* Fiber.await(fiber);
    assert.ok(
      Exit.isFailure(interrupted) && Cause.hasInterruptsOnly(interrupted.cause),
    );
    yield* Fiber.join(waiting);
    yield* clean(pid);
    yield* read(bob);

    let attempts = 0;
    yield* withActor(
      alice,
      Effect.gen(function* () {
        yield* check(alice);
        if (++attempts === 1) return yield* Effect.fail("retry");
      }),
    ).pipe(Effect.retry({ times: 1 }));
    assert.equal(attempts, 2);
    yield* clean(pid);
    yield* read(bob);
    const defect = new Error("domain defect");
    const died = yield* Effect.exit(
      withActor(alice, Effect.andThen(check(alice), Effect.die(defect))),
    );
    assert.ok(
      Exit.isFailure(died) &&
        died.cause.reasons.some(
          (r) => Cause.isDieReason(r) && r.defect === defect,
        ),
    );
    yield* clean(pid);
    assert.equal(refreshes, 1);
    console.log(
      `PID ${pid}: commit, rollback, cancellation, retry, defect and 20 concurrent requests isolated`,
    );

    // Invalidation can start the next connection before the failed checkout returns.
    rejectRefresh = true;
    const broken = yield* Effect.flip(
      withActor(
        alice,
        Effect.gen(function* () {
          yield* check(alice);
          const [row] =
            yield* admin`SELECT pg_terminate_backend(${pid}, 5000) AS stopped`;
          assert.equal(row.stopped, true);
          yield* visible();
        }),
      ),
    );
    assert.equal(broken._tag, "SqlError");
    assert.equal(yield* Effect.flip(withActor(bob, visible())), denied);
    rejectRefresh = false;
    const [{ pid: replacement }] = yield* unbound;
    assert.notEqual(replacement, pid);
    yield* clean(replacement);
    yield* Effect.all(
      [read(bob, replacement), read(alice, replacement), clean(replacement)],
      { concurrency: "unbounded" },
    );
    yield* clean(replacement);
    console.log(
      `PID ${replacement}: clean replacement after disconnect and rejected credential refresh`,
    );
  });

await Effect.runPromise(
  Effect.gen(function* () {
    const admin = yield* PgClient.make({
      ...connection,
      ssl: true,
      username: "fixture",
      password: Redacted.make(readFileSync("password", "utf8").trim()),
      maxConnections: 1,
    });
    yield* setup(admin);
    yield* exercise(admin).pipe(Effect.provide(pool));
  }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
);
