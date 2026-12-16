import assert from "node:assert/strict";
import {
  assertRuntimeRole,
  assertSqlDenied,
  createTestRoles,
  withTestActor,
} from "@effective-analytics/databricks-lakebase/testing";
import { readFileSync } from "node:fs";
import { PgClient } from "@effect/sql-pg";
import {
  actorMethod,
  LakebaseSql,
  withActor,
  withActorRetry,
} from "@effective-analytics/databricks-lakebase/postgres";
import {
  permissionDenied,
  Workspace,
} from "@effective-analytics/databricks-workspace";
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
  Schedule,
  Schema,
} from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";

const connection = {
  host: "127.0.0.1",
  port: Number(process.env.FIXTURE_PORT),
  database: "postgres",
};
const names = { owner: "migrator", runtime: "reader" };
const denied = permissionDenied("Synthetic credential failure");
let refreshes = 0;
let rejectRefresh = false;
const pool = (token) =>
  LakebaseSql.layer({
    ...connection,
    username: names.runtime,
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
const visible = actorMethod("records", "visible");
const note = actorMethod("records", "visible", {
  output: Schema.Struct({ body: Schema.String }),
  cardinality: "one",
});
const pause = actorMethod("records", "pause");
const setup = (owner) =>
  Effect.gen(function* () {
    yield* owner`CREATE SCHEMA records`;
    yield* owner`CREATE TABLE records.writes (actor text, code text)`;
    yield* owner`GRANT INSERT ON records.writes TO reader`;
    yield* owner`CREATE FUNCTION records.write_attempt(code text, abort boolean)
      RETURNS void LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO records.writes VALUES (current_setting('ea.actor_id'), $1);
        IF abort THEN RAISE EXCEPTION USING ERRCODE = code; END IF;
      END $$`;
    yield* owner`CREATE TABLE records.notes (workspace text, actor text, body text)`;
    yield* owner`INSERT INTO records.notes VALUES ('one','alice','A'), ('one','bob','B'), ('two','alice','other')`;
    yield* owner`ALTER TABLE records.notes ENABLE ROW LEVEL SECURITY`;
    yield* owner`CREATE POLICY own_notes ON records.notes TO reader USING (
    workspace = nullif(current_setting('ea.workspace_id', true), '')
    AND actor = nullif(current_setting('ea.actor_id', true), ''))`;
    yield* owner`CREATE VIEW records.filtered WITH (security_invoker=true) AS SELECT * FROM records.notes`;
    yield* owner`GRANT USAGE ON SCHEMA records TO reader`;
    yield* owner`GRANT SELECT ON records.notes, records.filtered TO reader`;
    yield* owner`CREATE FUNCTION records.visible() RETURNS TABLE(pid int, body text)
    LANGUAGE sql AS $$ SELECT pg_backend_pid(), body FROM records.filtered $$`;
    yield* owner`CREATE FUNCTION records.echo(text, boolean) RETURNS TABLE(payload text, flag boolean)
      LANGUAGE sql AS $$ SELECT $1, $2 $$`;
    yield* owner`CREATE FUNCTION records.pause() RETURNS void LANGUAGE sql AS $$ SELECT pg_sleep(30) $$`;
  });

const exercise = (admin) =>
  Effect.gen(function* () {
    const db = yield* LakebaseSql;
    const unbound = db.use(
      (sql) => sql`SELECT pg_backend_pid() AS pid, current_user AS role,
    nullif(current_setting('ea.workspace_id', true), '') AS workspace,
    nullif(current_setting('ea.actor_id', true), '') AS actor,
    (SELECT count(*)::int FROM records.notes) AS n`,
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
    yield* db.use((sql) =>
      Effect.gen(function* () {
        yield* assertRuntimeRole(sql, {
          ...names,
          schema: "records",
          tables: ["notes"],
          views: ["filtered"],
        });
        yield* assertSqlDenied(
          sql`ALTER TABLE records.notes DISABLE ROW LEVEL SECURITY`,
        );
        for (const actor of [
          alice,
          { ...alice, actorId: "" },
          { ...alice, workspaceId: "" },
          { ...alice, actorId: "unknown" },
        ]) {
          const rows = yield* withTestActor(
            sql,
            actor,
            sql`SELECT body FROM records.filtered`,
          );
          assert.deepEqual(rows, actor === alice ? [{ body: "A" }] : []);
        }
      }),
    );
    yield* clean(pid);
    assert.deepEqual(yield* withActor(alice, note()), { body: "A" });
    assert.deepEqual(yield* withActor(bob, note()), { body: "B" });
    const echo = actorMethod("records", "echo", {
      input: Schema.Tuple([
        Schema.fromJsonString(Schema.Struct({ id: Schema.Int })),
        Schema.Boolean,
      ]),
      output: Schema.Struct({ payload: Schema.String, flag: Schema.Boolean }),
      cardinality: "one",
    });
    assert.deepEqual(yield* withActor(alice, echo({ id: 1 }, true)), {
      payload: '{"id":1}',
      flag: true,
    });
    for (const invalid of [
      echo({ id: 1, extra: "secret" }, true),
      echo({ id: "secret" }, false),
      echo({ id: 1 }),
      echo({ id: 1 }, true, "secret"),
    ]) {
      const error = yield* Effect.flip(withActor(alice, invalid));
      assert.equal(error._tag, "ActorMethodInputError");
      assert.doesNotMatch(JSON.stringify(error), /secret/);
    }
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

    const write = actorMethod("records", "write_attempt");
    for (const code of ["40001", "40P01"]) {
      let attempts = 0;
      yield* withActorRetry(
        alice,
        Effect.gen(function* () {
          yield* check(alice);
          yield* write(code, ++attempts === 1);
        }),
      );
      assert.equal(attempts, 2);
      yield* clean(pid);
      yield* read(bob);
    }
    assert.deepEqual(
      yield* admin`SELECT actor, code FROM records.writes ORDER BY code`,
      [
        { actor: "alice", code: "40001" },
        { actor: "alice", code: "40P01" },
      ],
    );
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
      withActorRetry(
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
    assert.equal(yield* Effect.flip(withActorRetry(bob, visible())), denied);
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
      password: Redacted.make(readFileSync(0, "utf8")),
      maxConnections: 1,
    });
    const roles = yield* createTestRoles(admin, names);
    const owner = yield* PgClient.make({
      ...connection,
      ssl: true,
      ...roles.owner,
      maxConnections: 1,
    });
    yield* setup(owner);
    yield* exercise(admin).pipe(
      Effect.provide(pool(Redacted.value(roles.runtime.password))),
    );
  }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)),
);
