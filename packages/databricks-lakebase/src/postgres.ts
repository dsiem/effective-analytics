import { PgClient } from "@effect/sql-pg";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Redacted,
  Schema,
  type Scope,
} from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import type { Row } from "effect/sql/SqlConnection";
import { isSqlError, type SqlError } from "effect/sql/SqlError";
import type { SqlClient } from "effect/sql/SqlClient";
import { pgPassword, restoreCredentialFailure } from "./pg-credentials.js";
import {
  permissionDenied,
  type PermissionDenied,
  unavailable,
  type ServiceUnavailable,
  Workspace,
  isWorkspacePermissionDenied,
  type WorkspaceRequestError,
} from "@effective-analytics/databricks-workspace";

const postgresFailure =
  (
    deniedMessage: string,
    unavailableMessage = "Lakebase is unavailable. Check its connection settings.",
  ) =>
  (cause: WorkspaceRequestError | SqlError | Schema.SchemaError) => {
    if (cause._tag === "PermissionDenied") return cause;
    if (
      (cause._tag === "SqlError" &&
        cause.reason._tag === "AuthorizationError") ||
      isWorkspacePermissionDenied(cause)
    )
      return permissionDenied(deniedMessage);
    return unavailable("lakebase", unavailableMessage, cause);
  };

const Credential = Schema.Struct({ token: Schema.NonEmptyString });
const Endpoint = Schema.Struct({
  status: Schema.Struct({
    hosts: Schema.Struct({ host: Schema.NonEmptyString }),
  }),
});
const poolDefaults = {
  maxConnections: 4,
  connectTimeoutMs: 15_000,
  acquireTimeoutMs: 20_000,
  idleTimeoutMs: 30_000,
  connectionTtlMs: 45 * 60_000,
  statementTimeoutMs: 15_000,
};

export type LakebaseSqlOptions = {
  /** Positive integer limits. All durations are in milliseconds. */
  readonly pool?: Readonly<Partial<typeof poolDefaults>>;
  readonly username: string;
  readonly port?: number;
  readonly database?: string;
  readonly applicationName?: string;
  readonly deniedMessage?: string;
} & (
  | {
      readonly endpoint: string;
      readonly host?: string;
      readonly password?: Redacted.Redacted<string>;
    }
  | {
      readonly endpoint?: never;
      readonly host: string;
      readonly password: Redacted.Redacted<string>;
    }
);

const normalizeConnection = (
  options: LakebaseSqlOptions,
): LakebaseSqlOptions | undefined => {
  const { host: rawHost, endpoint: rawEndpoint, password, ...pool } = options;
  const host = rawHost?.trim();
  const endpoint = rawEndpoint?.trim();
  const hasPassword =
    password !== undefined && Redacted.value(password).length > 0;
  if (host && hasPassword) return { ...pool, host, password };
  if (!endpoint) return undefined;
  return {
    ...pool,
    endpoint,
    ...(host && { host }),
    ...(hasPassword && { password }),
  };
};

const makeClient = (options: LakebaseSqlOptions, pool: typeof poolDefaults) =>
  Effect.gen(function* () {
    const workspace = yield* Workspace;
    if (workspace.principal !== "app")
      return yield* permissionDenied("Lakebase requires an app workspace.");
    const host =
      options.host ||
      (yield* workspace.request(`/api/2.0/postgres/${options.endpoint}`).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Endpoint)),
        Effect.map((endpoint) => endpoint.status.hosts.host),
      ));
    const password = options.password
      ? Effect.succeed(options.password)
      : pgPassword(
          workspace
            .request("/api/2.0/postgres/credentials", "POST", {
              endpoint: options.endpoint,
            })
            .pipe(
              Effect.provideService(Workspace, workspace),
              Effect.flatMap(Schema.decodeUnknownEffect(Credential)),
              Effect.map((credential) => Redacted.make(credential.token)),
              Effect.mapError(
                postgresFailure(
                  options.deniedMessage ??
                    "You need permission to access Lakebase.",
                  "Lakebase credentials could not be refreshed. Check workspace authentication and endpoint permissions.",
                ),
              ),
            ),
        );
    return yield* PgClient.make({
      host,
      port: options.port ?? 5432,
      database: options.database ?? "databricks_postgres",
      username: options.username,
      password,
      ssl: true,
      minConnections: 0,
      maxConnections: pool.maxConnections,
      connectTimeout: pool.connectTimeoutMs,
      acquireTimeout: pool.acquireTimeoutMs,
      idleTimeout: pool.idleTimeoutMs,
      connectionTTL: pool.connectionTtlMs,
      startupParameters: { statement_timeout: String(pool.statementTimeoutMs) },
      applicationName: options.applicationName ?? "effective-analytics",
    });
  });

export class LakebaseSql extends Context.Service<
  LakebaseSql,
  {
    /** Run a feature operation on the shared client. */
    readonly use: <A, E, R>(
      run: (sql: SqlClient) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<
      A,
      E | ServiceUnavailable<"lakebase"> | PermissionDenied,
      R
    >;
  }
>()("@effective-analytics/databricks-lakebase/LakebaseSql") {
  static readonly layer = (options: LakebaseSqlOptions) =>
    Layer.effect(
      LakebaseSql,
      Effect.gen(function* () {
        const config = normalizeConnection(options);
        if (!config) {
          const failure = unavailable(
            "lakebase",
            "Configure a Lakebase endpoint or a PostgreSQL host and password.",
          );
          return { use: () => Effect.fail(failure) };
        }
        const pool = { ...poolDefaults };
        for (const key of Object.keys(pool) as (keyof typeof pool)[]) {
          const value = options.pool?.[key];
          if (value === undefined) continue;
          if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
            const failure = unavailable(
              "lakebase",
              `Lakebase pool.${key} must be an integer between 1 and 2147483647.`,
            );
            return { use: () => Effect.fail(failure) };
          }
          pool[key] = value;
        }
        const context = yield* Effect.context<
          Workspace | Reactivity.Reactivity | Scope.Scope
        >();
        // One pool per service lifetime. Failed or interrupted discovery can retry;
        // initialization stays lazy so an outage cannot block application startup.
        const client = yield* makeClient(config, pool).pipe(
          Effect.mapError(
            postgresFailure(
              options.deniedMessage ??
                "You need permission to access Lakebase.",
            ),
          ),
          Effect.provide(context),
          Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Infinity : 0)),
        );
        return {
          use: <A, E, R>(run: (sql: SqlClient) => Effect.Effect<A, E, R>) =>
            client.pipe(Effect.flatMap(run), restoreCredentialFailure),
        };
      }).pipe(Effect.provide(Reactivity.layer)),
    );
}

export interface LakebaseActor {
  readonly workspaceId: string;
  readonly actorId: string;
}

export class ActorTransactionError extends Data.TaggedError(
  "ActorTransactionError",
)<{
  readonly reason:
    | "InvalidRetryOptions"
    | "InvalidIdentity"
    | "NestedTransaction"
    | "OutsideTransaction"
    | "InvalidMethod";
}> {}

class ActorTransaction extends Context.Service<
  ActorTransaction,
  {
    readonly sql: SqlClient;
    readonly transaction: SqlClient["transactionService"]["Service"];
  }
>()("@effective-analytics/databricks-lakebase/ActorTransaction") {}

export type { ActorTransaction };

export interface ActorRetryOptions {
  /** Additional attempts after the first. Defaults to two. */
  readonly maxRetries?: number;
  /** Initial backoff in milliseconds. Defaults to 10. */
  readonly initialDelayMs?: number;
  /** Upper bound on each backoff in milliseconds. Defaults to 1000. */
  readonly maxDelayMs?: number;
}

// A connection error can mean the commit succeeded. Even a known rollback
// must not hide an interruption, defect or other concurrent failure.
const rolledBack = (cause: Cause.Cause<unknown>) => {
  const [reason] = cause.reasons;
  if (cause.reasons.length !== 1 || !reason || !Cause.isFailReason(reason))
    return false;
  const { error } = reason;
  return (
    isSqlError(error) &&
    (error.reason._tag === "SerializationError" ||
      error.reason._tag === "DeadlockError")
  );
};

/** Retry a replay-safe operation in a fresh actor transaction after a known conflict. */
export const withActorRetry = <A, E, R>(
  actor: LakebaseActor,
  operation: Effect.Effect<A, E, R>,
  options: ActorRetryOptions = {},
) =>
  Effect.gen(function* () {
    const { maxRetries = 2, initialDelayMs = 10, maxDelayMs = 1000 } = options;
    if (
      !Number.isSafeInteger(maxRetries) ||
      maxRetries < 0 ||
      !Number.isInteger(initialDelayMs) ||
      initialDelayMs < 1 ||
      !Number.isInteger(maxDelayMs) ||
      maxDelayMs < initialDelayMs ||
      maxDelayMs > 2_147_483_647
    )
      return yield* new ActorTransactionError({
        reason: "InvalidRetryOptions",
      });

    // Capture both identifiers together for this run, even if a caller reuses
    // the input object while the transaction waits for its next attempt.
    const { workspaceId, actorId } = actor ?? {};
    const attempt = withActor({ workspaceId, actorId }, operation);
    let delay = initialDelayMs;
    for (let retries = 0; ; retries++) {
      const exit = yield* Effect.exit(attempt);
      if (Exit.isSuccess(exit)) return exit.value;
      if (retries >= maxRetries || !rolledBack(exit.cause))
        return yield* Effect.failCause(exit.cause);
      yield* Effect.sleep(delay);
      delay = Math.min(maxDelayMs, delay * 2);
    }
  });

const validId = (id: unknown) =>
  typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id);

/** Bind trusted identity once, inside a fresh top-level native transaction. */
export const withActor = <A, E, R>(
  actor: LakebaseActor,
  operation: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { workspaceId, actorId } = actor ?? {};
    if (!validId(workspaceId) || !validId(actorId))
      return yield* new ActorTransactionError({ reason: "InvalidIdentity" });
    const nested = new ActorTransactionError({ reason: "NestedTransaction" });
    if ((yield* Effect.serviceOption(ActorTransaction))._tag === "Some")
      return yield* nested;
    const database = yield* LakebaseSql;
    return yield* database.use((sql) =>
      Effect.gen(function* () {
        if (
          (yield* Effect.serviceOption(sql.transactionService))._tag === "Some"
        )
          return yield* nested;
        // sql-pg reserves a pin until commit or rollback and retires it if
        // work is outstanding or the session has not returned to idle.
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* Effect.serviceOption(sql.transactionService);
            if (current._tag === "None")
              return yield* new ActorTransactionError({
                reason: "OutsideTransaction",
              });
            const transaction = current.value;
            yield* sql`SELECT pg_catalog.set_config('ea.workspace_id', ${workspaceId}, true),
                         pg_catalog.set_config('ea.actor_id', ${actorId}, true)`;
            return yield* Effect.provideService(operation, ActorTransaction, {
              sql,
              transaction,
            });
          }),
        );
      }),
    );
  });

type Argument = string | number | boolean | null;
const identifier = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;

/** Declare a trusted application function. Request data supplies only scalar values. */
export const actorMethod =
  (schema: string, name: string) =>
  (
    ...args: readonly Argument[]
  ): Effect.Effect<
    readonly Row[],
    ActorTransactionError | SqlError,
    ActorTransaction
  > =>
    Effect.gen(function* () {
      const bound = yield* Effect.serviceOption(ActorTransaction);
      if (bound._tag === "None")
        return yield* new ActorTransactionError({
          reason: "OutsideTransaction",
        });
      const { sql, transaction } = bound.value;
      const active = yield* Effect.serviceOption(sql.transactionService);
      if (active._tag === "None" || active.value !== transaction)
        return yield* new ActorTransactionError({
          reason: "OutsideTransaction",
        });
      if (
        typeof schema !== "string" ||
        typeof name !== "string" ||
        !identifier.test(schema) ||
        /^pg_/i.test(schema) ||
        !identifier.test(name) ||
        args.some(
          (a) =>
            a !== null &&
            typeof a !== "string" &&
            typeof a !== "number" &&
            typeof a !== "boolean",
        )
      )
        return yield* new ActorTransactionError({ reason: "InvalidMethod" });
      const params = sql.csv(args.map((value) => sql`${value}`));
      return yield* sql`SELECT * FROM ${sql(schema)}.${sql(name)}(${params})`;
    });
