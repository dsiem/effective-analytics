import { Clock, Effect, Exit, Layer, Schema } from "effect";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import {
  permissionDenied,
  type ServiceUnavailable,
} from "@effective-analytics/workbench-core/errors";
import { makeAdmission } from "./admission.js";
import { OperationTimeout } from "./errors.js";
import { AuthenticationError, isSqlError, SqlError } from "effect/sql/SqlError";
import { FetchHttpClient } from "effect/http";
import { Workspace, workspace, type ProxyHeaders } from "./workspace.js";
import type { AppCredentials } from "./credentials.js";

type WarehouseOptions = Omit<
  DatabricksClient.DatabricksClientConfig,
  "host" | "accessToken"
>;

export const warehouse = (options: WarehouseOptions) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const workspace = yield* Workspace;
      const client = DatabricksClient.layer({
        ...options,
        host: workspace.host,
        fetch: options.fetch ?? (yield* FetchHttpClient.Fetch),
        accessToken: workspace.accessToken.pipe(
          Effect.mapError((cause) =>
            cause._tag === "SqlError"
              ? cause
              : new SqlError({
                  reason: new AuthenticationError({
                    cause,
                    message: "Authentication unavailable",
                    operation: "authenticate",
                  }),
                }),
          ),
        ),
      });
      // Layer.provide hides its inputs. Keep the matching identity with the client.
      return Layer.merge(Layer.succeed(Workspace, workspace), client);
    }),
  );

export const lakehouse = ({
  host,
  cacheScope,
  ...options
}: WarehouseOptions & {
  readonly host: string;
  readonly cacheScope?: string;
}) => {
  const identity = workspace(
    host,
    cacheScope?.trim()
      ? JSON.stringify([cacheScope, options.warehouseId])
      : undefined,
  );

  return {
    asApp: (credentials: AppCredentials) =>
      warehouse(options).pipe(Layer.provide(identity.asApp(credentials))),
    asUser: (headers: ProxyHeaders) =>
      warehouse(options).pipe(Layer.provide(identity.asUser(headers))),
  };
};

export const makeQueries = (concurrency: number) => {
  const admit = makeAdmission({
    service: "warehouse",
    concurrency,
    timeout: "90 seconds",
  });
  const queries = <E extends ServiceUnavailable>(errors: {
    readonly deniedMessage: string;
    readonly unavailable: (cause: unknown) => E;
  }) => {
    const run = <A>(operation: Effect.Effect<A, unknown>) =>
      operation.pipe(
        Effect.mapError((cause) => {
          if (isSqlError(cause) && cause.reason.operation !== "authenticate") {
            if (DatabricksClient.isStatementTimeout(cause))
              return new OperationTimeout({
                service: "warehouse",
                message: "The warehouse query timed out. Try again.",
              });
            if (DatabricksClient.isStatementDenied(cause))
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

  return queries;
};

export function observeRead<A, E, R>(
  read: Effect.Effect<A, E, R>,
  context: { report: string; requestId: string },
) {
  return Effect.gen(function* () {
    const start = yield* Clock.currentTimeNanos;
    const statementIds: string[] = [];
    return yield* read.pipe(
      Effect.provideService(DatabricksClient.StatementObserver, (id) =>
        statementIds.push(id),
      ),
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          const elapsed = (yield* Clock.currentTimeNanos) - start;
          yield* Effect.logInfo("Warehouse report", {
            ...context,
            outcome: Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag,
            durationMs: Number(elapsed / 1_000_000n),
            statementCount: statementIds.length,
            statementIds,
          });
        }),
      ),
    );
  }).pipe(Effect.withSpan("warehouse.report", { attributes: context }));
}
