import { PgClient } from "@effect/sql-pg";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Schedule,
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

// A connection error can mean the commit succeeded. Even a known rollback
// must not hide an interruption, defect or other concurrent failure.
const isSingleConflict = (cause: Cause.Cause<unknown>) => {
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

/** Retry a replay-safe actor transaction at most twice after a confirmed conflict. */
export const withActorRetry = <A, E, R>(
  actor: LakebaseActor,
  operation: Effect.Effect<A, E, R>,
) =>
  Effect.suspend(() => {
    // Capture the identity once per run so every attempt binds the same actor.
    const { workspaceId, actorId } = actor ?? {};
    return withActor({ workspaceId, actorId }, operation).pipe(
      // Inspect the entire cause so a conflict cannot mask another failure.
      Effect.sandbox,
      Effect.retry({
        while: isSingleConflict,
        times: 2,
        schedule: Schedule.exponential("10 millis"),
      }),
      Effect.catch(Effect.failCause),
    );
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

type ActorMethod<
  A,
  E = never,
  Args extends readonly unknown[] = readonly Argument[],
> = (
  ...args: Args
) => Effect.Effect<A, ActorTransactionError | SqlError | E, ActorTransaction>;

/** Input failures omit arguments and schema diagnostics, which may contain private data. */
export class ActorMethodInputError extends Data.TaggedError(
  "ActorMethodInputError",
) {}

const isArgument = (value: unknown): value is Argument =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

const rawMethod = (
  schema: string,
  name: string,
  input?: Schema.Encoder<readonly Argument[]>,
) => {
  const encode =
    input && Schema.encodeUnknownEffect(input, { onExcessProperty: "error" });
  return (...args: readonly unknown[]) =>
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
        !identifier.test(name)
      )
        return yield* new ActorTransactionError({ reason: "InvalidMethod" });

      const values = encode
        ? yield* encode(args).pipe(
            Effect.mapError(() => new ActorMethodInputError()),
          )
        : args;
      if (!Array.isArray(values) || !values.every(isArgument))
        return yield* new ActorTransactionError({ reason: "InvalidMethod" });
      const params = sql.csv(values.map((value) => sql`${value}`));
      return yield* sql`SELECT * FROM ${sql(schema)}.${sql(name)}(${params})`;
    });
};

/** Result failures omit the rows and schema diagnostics, which may contain private data. */
export class ActorMethodResultError extends Data.TaggedError(
  "ActorMethodResultError",
)<{
  readonly reason: "UnexpectedRowCount" | "InvalidRow";
}> {}

type Cardinality = "one" | "optional" | "many";
type Result<A, C extends Cardinality> = C extends "many"
  ? readonly A[]
  : C extends "optional"
    ? Option.Option<A>
    : A;

/** Encode typed arguments inside the actor transaction before executing the method. */
export function actorMethod<
  A,
  C extends Cardinality,
  Args extends readonly unknown[],
>(
  schema: string,
  name: string,
  options: {
    readonly input: Schema.Codec<Args, readonly Argument[], unknown>;
    readonly output: Schema.Decoder<A>;
    readonly cardinality: C;
  },
): ActorMethod<
  Result<A, C>,
  ActorMethodInputError | ActorMethodResultError,
  Args
>;
/** Decode each row before the transaction can commit. */
export function actorMethod<A, C extends Cardinality>(
  schema: string,
  name: string,
  options: {
    readonly input?: never;
    readonly output: Schema.Decoder<A>;
    readonly cardinality: C;
  },
): ActorMethod<Result<A, C>, ActorMethodResultError>;
// Keep the raw overload last for Parameters and ReturnType.
/** Declare a trusted application function. Request data supplies only scalar values. */
export function actorMethod(
  schema: string,
  name: string,
): ActorMethod<readonly Row[]>;
export function actorMethod(
  schema: string,
  name: string,
  options?: {
    readonly input?: Schema.Encoder<readonly Argument[]>;
    readonly output: Schema.Decoder<unknown>;
    readonly cardinality: Cardinality;
  },
): ActorMethod<unknown, ActorMethodInputError | ActorMethodResultError> {
  if (options === undefined) return rawMethod(schema, name);
  const { input, output, cardinality } = options ?? {};
  if (
    (input !== undefined && !Schema.isSchema(input)) ||
    !Schema.isSchema(output) ||
    !["one", "optional", "many"].includes(cardinality)
  ) {
    return () =>
      Effect.fail(new ActorTransactionError({ reason: "InvalidMethod" }));
  }
  const run = rawMethod(schema, name, input);
  const decode = Schema.decodeUnknownEffect(output);
  const row = (value: unknown) =>
    decode(value).pipe(
      Effect.mapError(
        () => new ActorMethodResultError({ reason: "InvalidRow" }),
      ),
    );
  return (...args: readonly unknown[]) =>
    Effect.gen(function* () {
      const rows = yield* run(...args);
      if (cardinality === "many") return yield* Effect.forEach(rows, row);
      if (cardinality === "optional" && rows.length === 0) return Option.none();
      if (rows.length !== 1)
        return yield* new ActorMethodResultError({
          reason: "UnexpectedRowCount",
        });
      const value = yield* row(rows[0]);
      return cardinality === "optional" ? Option.some(value) : value;
    });
}
