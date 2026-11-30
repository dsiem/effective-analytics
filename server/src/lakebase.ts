import { PgClient } from "@effect/sql-pg";
import {
  Context,
  Effect,
  Exit,
  Layer,
  Redacted,
  Schema,
  type Scope,
  Semaphore,
} from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import type { SqlClient } from "effect/sql/SqlClient";
import { postgresFailure } from "@dsiem/workbench-core/errors";
import { type AuthMode, currentDatabricksUser } from "./databricks-auth.js";
import {
  permissionDenied,
  type PermissionDenied,
  unavailable,
  type ServiceError,
  type ServiceUnavailable,
} from "./errors.js";
import { pgPassword, restoreCredentialFailure } from "./pg-credentials.js";
import { Settings } from "./settings.js";
import { Workspace } from "./workspace.js";

const Credential = Schema.Struct({ token: Schema.NonEmptyString });
const Endpoint = Schema.Struct({
  status: Schema.Struct({
    hosts: Schema.Struct({ host: Schema.NonEmptyString }),
  }),
});
const maxConnections = 4;
const accessMessage = "You need permission to access saved views and comments.";

const openClient = (
  settings: typeof Settings.Service,
  workspace: typeof Workspace.Service,
  user?: { readonly email: string; readonly token: Redacted.Redacted<string> },
) =>
  Effect.gen(function* () {
    const host =
      settings.pgHost ||
      (yield* workspace
        .request(
          `/api/2.0/postgres/${settings.lakebaseEndpoint}`,
          "GET",
          undefined,
          user?.token,
        )
        .pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Endpoint)),
          Effect.map((endpoint) => endpoint.status.hosts.host),
        ));
    const password =
      !user && !settings.appName && Redacted.value(settings.pgPassword)
        ? Effect.succeed(settings.pgPassword)
        : pgPassword(
            workspace
              .request(
                "/api/2.0/postgres/credentials",
                "POST",
                {
                  endpoint: settings.lakebaseEndpoint,
                },
                user?.token,
              )
              .pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(Credential)),
                Effect.map((credential) => Redacted.make(credential.token)),
                Effect.mapError(
                  postgresFailure(
                    accessMessage,
                    "Lakebase credentials could not be refreshed. Check workspace authentication and endpoint permissions.",
                  ),
                ),
              ),
          );
    return yield* PgClient.make({
      host,
      port: settings.pgPort,
      database: settings.pgDatabase,
      username:
        user?.email ??
        (settings.appName
          ? settings.clientId
          : settings.pgUser || settings.clientId),
      password,
      ssl: true,
      minConnections: 0,
      maxConnections: user ? 1 : maxConnections,
      connectTimeout: "15 seconds",
      acquireTimeout: "20 seconds",
      idleTimeout: "30 seconds",
      connectionTTL: "45 minutes",
      startupParameters: { statement_timeout: "15000" },
      applicationName: "databricks-effect-app",
    });
  });

export const makeLakebaseClient = Effect.gen(function* () {
  return yield* openClient(yield* Settings, yield* Workspace);
});

export type UseLakebase = <A, E extends ServiceError, R>(
  run: (sql: SqlClient) => Effect.Effect<A, E, R>,
) => Effect.Effect<A, E | ServiceUnavailable<"lakebase"> | PermissionDenied, R>;

export class Lakebase extends Context.Service<
  Lakebase,
  (mode: AuthMode) => UseLakebase
>()("app/Lakebase") {
  static readonly layer = Layer.effect(
    Lakebase,
    Effect.gen(function* () {
      const settings = yield* Settings;
      const workspace = yield* Workspace;
      const reactivity = yield* Reactivity.Reactivity;
      // The shared pool keeps the context it was opened with for future connections.
      const appContext = yield* Effect.context<
        Scope.Scope | Reactivity.Reactivity
      >();
      const client = yield* openClient(settings, workspace).pipe(
        Effect.mapError(postgresFailure(accessMessage)),
        Effect.setContext(appContext),
        Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Infinity : 0)),
      );
      const userConnections = Semaphore.makeUnsafe(maxConnections);
      return (mode: AuthMode): UseLakebase => {
        if (mode === "app") {
          if (!settings.pgHost && !settings.lakebaseEndpoint)
            return () =>
              Effect.fail(
                unavailable(
                  "lakebase",
                  "Configure the Lakebase connection. See DEPLOYMENT.md for setup commands.",
                ),
              );
          return (run) =>
            client.pipe(Effect.flatMap(run), restoreCredentialFailure);
        }
        return (run) =>
          Effect.gen(function* () {
            const user = yield* currentDatabricksUser;
            if (!user.email)
              return yield* permissionDenied(
                "A Databricks user email is required to connect to Lakebase.",
              );
            if (!settings.lakebaseEndpoint)
              return yield* unavailable(
                "lakebase",
                "Set LAKEBASE_ENDPOINT to generate Lakebase user credentials.",
              );
            return yield* openClient(settings, workspace, {
              email: user.email,
              token: user.token,
            }).pipe(
              Effect.provideService(Reactivity.Reactivity, reactivity),
              Effect.mapError(postgresFailure(accessMessage)),
              Effect.flatMap(run),
              restoreCredentialFailure,
              Effect.scoped,
              (operation) => userConnections.withPermit(operation),
            );
          });
      };
    }).pipe(Effect.provide(Reactivity.layer)),
  );
}
