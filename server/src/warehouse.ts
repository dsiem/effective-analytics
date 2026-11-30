import { Context, Effect, Layer, Option, Schema } from "effect";
import { AuthenticationError, isSqlError, SqlError } from "effect/sql/SqlError";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DatabricksClient } from "@dsiem/sql-warehouse";
import { makeAdmission } from "./admission.js";
import {
  OperationTimeout,
  PermissionDenied,
  permissionDenied,
  type ServiceUnavailable,
  unavailable,
} from "./errors.js";
import type { AuthMode } from "./databricks-auth.js";
import { Settings } from "./settings.js";
import { Workspace, workspaceFor } from "./workspace.js";

const makeWarehouse = Effect.gen(function* () {
  const settings = yield* Settings;
  const { host, warehouseId } = settings;
  if (!host || !warehouseId) return (_mode: AuthMode) => Option.none();

  const workspace = yield* Workspace;
  const admit = makeAdmission({
    service: "warehouse",
    concurrency: settings.warehouseConcurrency,
    timeout: "90 seconds",
  });
  const makeClient = (mode: AuthMode) =>
    DatabricksClient.make({
      host,
      warehouseId,
      accessToken: workspaceFor(mode, workspace).accessToken.pipe(
        Effect.mapError(
          (cause) =>
            new SqlError({
              reason: new AuthenticationError({
                cause,
                message: "Authentication unavailable",
                operation: "authenticate",
              }),
            }),
        ),
      ),
      queryTimeout: "90 seconds",
      allowDatabricksStorageProxy: !!settings.appName,
    }).pipe(
      Effect.tapError(() =>
        Effect.logError("Invalid SQL client configuration", {
          workspaceHost: host,
        }),
      ),
      Effect.mapError((cause) =>
        unavailable("warehouse", "Invalid SQL warehouse configuration.", cause),
      ),
    );

  const clients = yield* Effect.all({
    app: makeClient("app"),
    user: makeClient("user"),
  });
  const queries =
    (mode: AuthMode) =>
    <E extends ServiceUnavailable>(errors: {
      readonly deniedMessage: string;
      readonly unavailable: (cause: unknown) => E;
    }) => {
      const run = <A>(operation: Effect.Effect<A, unknown>) =>
        operation.pipe(
          Effect.mapError((cause) => {
            if (isSqlError(cause)) {
              if (
                cause.reason._tag === "AuthenticationError" &&
                mode === "user"
              )
                return cause.reason.cause instanceof PermissionDenied
                  ? cause.reason.cause
                  : permissionDenied(
                      "Sign in again to access the SQL warehouse.",
                    );
              if (DatabricksClient.isStatementTimeout(cause))
                return new OperationTimeout({
                  service: "warehouse",
                  message: "The warehouse query timed out. Try again.",
                });
              if (
                cause.reason._tag === "AuthorizationError" &&
                cause.reason.operation !== "download"
              )
                return permissionDenied(errors.deniedMessage);
            }
            return errors.unavailable(cause);
          }),
          admit.effect,
        );
      const read = <A>(
        schema: Schema.Decoder<A>,
        statement: Effect.Effect<ReadonlyArray<unknown>, unknown>,
      ) =>
        run(
          SqlSchema.findAll({
            Request: Schema.Void,
            Result: schema,
            execute: () => statement,
          })(undefined),
        );
      return { run, read };
    };

  return (mode: AuthMode) =>
    Option.some({ sql: clients[mode], queries: queries(mode) });
});

export class Warehouse extends Context.Service<
  Warehouse,
  Effect.Success<typeof makeWarehouse>
>()("app/Warehouse") {
  static readonly layer = Layer.effect(this, makeWarehouse).pipe(
    Layer.provide(Reactivity.layer),
  );
}
