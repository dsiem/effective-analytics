import { PgClient } from "@effect/sql-pg";
import {
  Context,
  Effect,
  Exit,
  Layer,
  Redacted,
  Schema,
  type Scope,
} from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import type { SqlError } from "effect/sql/SqlError";
import type { SqlClient } from "effect/sql/SqlClient";
import {
  permissionDenied,
  type PermissionDenied,
  unavailable,
  type ServiceUnavailable,
} from "@effective-analytics/service-contracts/errors";
import { pgPassword, restoreCredentialFailure } from "./pg-credentials.js";
import {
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
export type LakebaseOptions = {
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
  options: LakebaseOptions,
): LakebaseOptions | undefined => {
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

const makeClient = (options: LakebaseOptions) =>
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
      maxConnections: 4,
      connectTimeout: "15 seconds",
      acquireTimeout: "20 seconds",
      idleTimeout: "30 seconds",
      connectionTTL: "45 minutes",
      startupParameters: { statement_timeout: "15000" },
      applicationName: options.applicationName ?? "effective-analytics",
    });
  });

export class Lakebase extends Context.Service<
  Lakebase,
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
>()("@effective-analytics/databricks-lakebase/Lakebase") {
  static readonly layer = (options: LakebaseOptions) =>
    Layer.effect(
      Lakebase,
      Effect.gen(function* () {
        const config = normalizeConnection(options);
        if (!config) {
          const failure = unavailable(
            "lakebase",
            "Configure a Lakebase endpoint or a PostgreSQL host and password.",
          );
          return { use: () => Effect.fail(failure) };
        }
        const context = yield* Effect.context<
          Workspace | Reactivity.Reactivity | Scope.Scope
        >();
        // One pool per service lifetime. Failed or interrupted discovery can retry;
        // initialization stays lazy so an outage cannot block application startup.
        const client = yield* makeClient(config).pipe(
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
