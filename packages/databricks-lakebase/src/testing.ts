// Node integration tests only. Never re-export from the application entry points.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { Effect, Redacted } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type { LakebaseActor } from "./postgres.js";

const loopback = "127.0.0.1";
async function availablePort() {
  const probe = createServer();
  await new Promise<void>((resolve, reject) =>
    probe.once("error", reject).listen(0, loopback, resolve),
  );
  try {
    const address = probe.address();
    assert.ok(address && typeof address !== "string");
    return address.port;
  } finally {
    await new Promise<void>((resolve) => probe.close(() => resolve()));
  }
}

export interface TestPostgres {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly username: string;
  readonly password: Redacted.Redacted<string>;
  readonly ssl: false | { readonly ca: string };
  /** For Node child processes that require NODE_EXTRA_CA_CERTS at startup. */
  readonly caFile?: string;
}

/** Start a private Unix socket or TLS loopback cluster for the callback's lifetime. */
export async function withPostgres<A>(
  use: (admin: TestPostgres) => Promise<A>,
  options: { readonly tls?: boolean } = {},
): Promise<A> {
  // Keep the socket path short and free of shell metacharacters for pg_ctl -o.
  const cwd = await mkdtemp("/tmp/ea-pg-");
  const ctl = (...args: string[]) =>
    execFileSync("pg_ctl", ["-D", "data", "-w", ...args], { cwd });
  let started = false;
  try {
    const username = "fixture";
    const password = randomBytes(24).toString("hex");
    await writeFile(join(cwd, "password"), password + "\n", { mode: 0o600 });
    execFileSync(
      "initdb",
      [
        "-D",
        "data",
        "-U",
        username,
        "--pwfile=password",
        "--auth=scram-sha-256",
        "--no-locale",
        "-E",
        "UTF8",
      ],
      { cwd },
    );
    const port = options.tls ? await availablePort() : 5432;
    const caFile = join(cwd, "data/server.crt");
    if (options.tls) {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=localhost",
          "-addext",
          "subjectAltName=IP:127.0.0.1,DNS:localhost",
          "-keyout",
          "data/server.key",
          "-out",
          "data/server.crt",
        ],
        { cwd, stdio: "pipe" },
      );
      await chmod(join(cwd, "data/server.key"), 0o600);
    }
    const server = options.tls
      ? `-h ${loopback} -p ${port} -c unix_socket_directories='' -c ssl=on`
      : `-h '' -k ${cwd} -p ${port}`;
    ctl("-l", "server.log", "-o", server, "start");
    started = true;
    return await use({
      database: "postgres",
      username,
      password: Redacted.make(password),
      port,
      host: options.tls ? loopback : cwd,
      ...(options.tls
        ? { caFile, ssl: { ca: await readFile(caFile, "utf8") } }
        : { ssl: false }),
    });
  } finally {
    // Preserve the data directory if the server could still be running.
    if (started || existsSync(join(cwd, "data/postmaster.pid")))
      ctl("-m", "fast", "stop");
    await rm(cwd, { recursive: true, force: true });
  }
}

/** Provision independent logins on a disposable cluster. Only the owner can create schemas. */
export const createTestRoles = (
  admin: SqlClient,
  names: { readonly owner: string; readonly runtime: string },
) =>
  Effect.gen(function* () {
    const login = (username: string) =>
      Effect.gen(function* () {
        assert.match(username, /^[a-z_][a-z0-9_]{0,62}$/);
        const password = randomBytes(24).toString("hex");
        // PostgreSQL utility statements cannot bind password parameters.
        yield* admin.unsafe(
          `CREATE ROLE "${username}" LOGIN PASSWORD '${password}'`,
        );
        return { username, password: Redacted.make(password) };
      });
    const owner = yield* login(names.owner);
    const runtime = yield* login(names.runtime);
    const [db] = yield* admin<{
      name: string;
    }>`SELECT current_database() AS name`;
    assert.ok(db);
    yield* admin`GRANT CREATE ON DATABASE ${admin(db.name)} TO ${admin(names.owner)}`;
    return { owner, runtime };
  }).pipe(admin.withTransaction);

interface PolicyFixture {
  readonly owner: string;
  readonly runtime: string;
  readonly schema: string;
  readonly tables: readonly string[];
  readonly views?: readonly string[];
}

/** Run on the runtime connection after migration, before exercising product policies. */
export const assertRuntimeRole = (client: SqlClient, fixture: PolicyFixture) =>
  Effect.gen(function* () {
    const sql = client.withoutTransforms();
    const { owner, runtime, schema } = fixture;
    const [role] = yield* sql`
      SELECT current_user AS role, session_user AS login,
        rolsuper, rolbypassrls, rolcreaterole, rolcreatedb,
        pg_has_role(current_user, ${owner}::name, 'MEMBER') AS owner_member,
        has_database_privilege(current_database(), 'CREATE') AS database_create,
        has_schema_privilege(${schema}::name,'CREATE') AS schema_create,
        has_schema_privilege('public','CREATE') AS public_create
      FROM pg_roles WHERE rolname = current_user`;
    assert.deepEqual(role, {
      role: runtime,
      login: runtime,
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      owner_member: false,
      database_create: false,
      schema_create: false,
      public_create: false,
    });
    for (const table of fixture.tables) {
      const [row] = yield* sql`
        SELECT row_security_active(c.oid) AS active, pg_get_userbyid(c.relowner) AS owner
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = ${schema} AND c.relname = ${table} AND c.relkind IN ('r','p')`;
      assert.deepEqual(
        row,
        { active: true, owner },
        `Expected active RLS on ${schema}.${table}`,
      );
    }
    for (const view of fixture.views ?? []) {
      const [row] = yield* sql`
        SELECT pg_get_userbyid(c.relowner) AS owner
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
          pg_options_to_table(c.reloptions) o
        WHERE n.nspname = ${schema} AND c.relname = ${view} AND c.relkind = 'v'
          AND o.option_name = 'security_invoker' AND o.option_value::boolean`;
      assert.deepEqual(
        row,
        { owner },
        `Expected invoker view ${schema}.${view}`,
      );
    }
  });

/** Exercise raw policies, including invalid or empty settings rejected by withActor. */
export const withTestActor = <A, E, R>(
  sql: SqlClient,
  actor: LakebaseActor,
  operation: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    assert.equal(
      (yield* Effect.serviceOption(sql.transactionService))._tag,
      "None",
      "Nested test actor",
    );
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT set_config('ea.workspace_id', ${actor.workspaceId}, true),
        set_config('ea.actor_id', ${actor.actorId}, true)`;
        return yield* operation;
      }),
    );
  });

/** Assert PostgreSQL insufficient_privilege. Wrap the entire transaction so it rolls back. */
export const assertSqlDenied = <A, R>(
  operation: Effect.Effect<A, SqlError, R>,
) =>
  Effect.match(operation, {
    onSuccess: () => assert.fail("Expected SQLSTATE 42501"),
    onFailure: (error) => {
      const cause = error.cause.cause;
      assert.ok(typeof cause === "object" && cause !== null && "code" in cause);
      assert.equal(cause.code, "42501");
    },
  });
