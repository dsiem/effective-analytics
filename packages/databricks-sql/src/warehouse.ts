import { Clock, Effect, Exit, Layer, Predicate, Schema } from "effect";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DatabricksClient } from "./index.js";
import { isSqlError } from "effect/sql/SqlError";
import { FetchHttpClient } from "effect/http";
import { isUuid, ReportRequestId } from "./internal/execution.js";
import {
  permissionDenied,
  type ServiceUnavailable,
  Workspace,
  workspace,
  type ProxyHeaders,
  type AppCredentials,
  makeAdmission,
  OperationTimeout,
} from "@effective-analytics/databricks-workspace";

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
        accessToken: workspace.accessToken,
      });
      // Layer.provide hides its inputs. Keep the matching identity with the client.
      return Layer.merge(Layer.succeed(Workspace, workspace), client);
    }),
  );

export const warehouseSession = ({
  host,
  ...options
}: WarehouseOptions & { readonly host: string }) => {
  const identity = workspace(host);

  return {
    asApp: (credentials: AppCredentials) =>
      warehouse(options).pipe(Layer.provide(identity.asApp(credentials))),
    asUser: (headers: ProxyHeaders) =>
      warehouse(options).pipe(Layer.provide(identity.asUser(headers))),
  };
};

/** Classify a delegated warehouse read. Only the caller knows whether it chose viewer mode. */
export function isViewerDenial(error: unknown): boolean {
  if (Predicate.isTagged(error, "PermissionDenied")) return true;
  if (!isSqlError(error)) return false;
  const { _tag, operation } = error.reason;
  // Credential acquisition and signed storage downloads have separate authority.
  return (
    (_tag === "AuthenticationError" || _tag === "AuthorizationError") &&
    (operation === "submit" ||
      operation === "poll" ||
      operation === "execute" ||
      operation === "metadata")
  );
}

export const makeQueries = (concurrency: number) => {
  const admit = makeAdmission({
    concurrency,
    timeout: "90 seconds",
    onTimeout: () =>
      new OperationTimeout({
        service: "warehouse",
        message:
          "Warehouse query timed out while waiting or running. Try again.",
      }),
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

/** Correlate a report with all of its submissions, including a lost reply. */
export function observeRead<A, E, R>(
  read: Effect.Effect<A, E, R>,
  { report, requestId }: { report: string; requestId: string },
) {
  return Effect.gen(function* () {
    const context = {
      report,
      requestId: isUuid(requestId) ? requestId : crypto.randomUUID(),
    };
    const start = yield* Clock.currentTimeNanos;
    let statementCount = 0;
    const statementIds: string[] = [];
    return yield* read.pipe(
      Effect.provideService(ReportRequestId, context.requestId),
      Effect.provideService(DatabricksClient.StatementObserver, (id) => {
        statementCount++;
        if (isUuid(id)) statementIds.push(id);
      }),
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          const elapsed = (yield* Clock.currentTimeNanos) - start;
          yield* Effect.logInfo("Warehouse report", {
            ...context,
            outcome: Exit.hasInterrupts(exit) ? "Interrupted" : exit._tag,
            durationMs: Number(elapsed / 1_000_000n),
            statementCount,
            statementIds,
          });
        }),
      ),
      Effect.withSpan("warehouse.report", { attributes: context }),
    );
  });
}
