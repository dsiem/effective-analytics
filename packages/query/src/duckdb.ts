import {
  blobValue,
  type DuckDBConnection,
  DuckDBInstance,
  type DuckDBResult,
  type DuckDBValue,
  timestampValue,
} from "@duckdb/node-api";
import {
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  type Scope,
  Semaphore,
  Stream,
} from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import { SqlError, UnknownError } from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import * as Compute from "./compute.js";
import { duckdbCapabilities } from "./planner.js";

function sqlError(cause: unknown, operation: string) {
  return new SqlError({
    reason: new UnknownError({
      cause,
      operation,
      message: cause instanceof Error ? cause.message : String(cause),
    }),
  });
}

function parameter(value: unknown): DuckDBValue {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "string"
  )
    return value;
  if (value instanceof Date)
    return timestampValue(BigInt(value.getTime()) * 1_000n);
  if (value instanceof Uint8Array || value instanceof Int8Array)
    return blobValue(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    );
  throw new TypeError("Unsupported DuckDB SQL parameter");
}

function rowObjects(names: readonly string[], rows: readonly DuckDBValue[][]) {
  // Object.fromEntries preserves SQL aliases such as "__proto__" as own fields.
  return rows.map((row) =>
    Object.fromEntries(names.map((name, i) => [name, row[i]])),
  );
}

const closeResult = (result: DuckDBResult) => result.closeSync();

function adapt(
  native: DuckDBConnection,
  usage: "statement" | "reserved",
): Connection {
  const lease = Semaphore.makeUnsafe(1);

  // Finish the interrupted native operation before releasing its connection.
  function call<A>(
    operation: string,
    run: () => Promise<A>,
    discard?: (value: A) => void,
  ) {
    const request = Effect.tryPromise({
      try: run,
      catch: (cause) => sqlError(cause, operation),
    });
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const pending = yield* Effect.forkChild(request, {
          startImmediately: true,
          uninterruptible: true,
        });
        return yield* restore(Fiber.join(pending)).pipe(
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              native.interrupt();
              // DuckDB may still return a result after an interrupt.
              const exit = yield* Fiber.await(pending);
              if (Exit.isSuccess(exit)) discard?.(exit.value);
            }),
          ),
        );
      }),
    );
  }

  const open = (
    text: string,
    params: readonly unknown[],
    operation: "execute" | "stream",
  ) =>
    call(
      operation,
      () => {
        const values = params.length ? params.map(parameter) : undefined;
        // A live stream blocks its connection. Materialize on reserved connections
        // so the consumer can issue other statements between chunks.
        return operation === "stream" && usage === "statement"
          ? native.stream(text, values)
          : native.run(text, values);
      },
      closeResult,
    );

  const scopedResult = (
    text: string,
    params: readonly unknown[],
    operation: "execute" | "stream",
  ) =>
    Effect.acquireRelease(
      open(text, params, operation),
      (result) => Effect.sync(() => closeResult(result)),
      { interruptible: true },
    );

  const materialize = <A>(
    text: string,
    params: readonly unknown[],
    read: (result: DuckDBResult) => Promise<A>,
  ) =>
    lease.withPermit(
      Effect.scoped(
        Effect.flatMap(scopedResult(text, params, "execute"), (result) =>
          call("execute", () => read(result)),
        ),
      ),
    );

  const execute: Connection["execute"] = (text, params, transform) =>
    materialize(text, params, async (result) => {
      const rows = rowObjects(result.columnNames(), await result.getRows());
      return transform ? transform(rows) : rows;
    });
  const executeValues: Connection["executeValues"] = (text, params) =>
    materialize(text, params, (result) => result.getRows());
  return {
    execute,
    executeUnprepared: execute,
    executeValues,
    executeValuesUnprepared: executeValues,
    executeRaw: (text, params) =>
      lease.withPermit(open(text, params, "execute")),
    executeStream: (text, params, transform) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const result = yield* lease.withPermit(
            scopedResult(text, params, "stream"),
          );
          const names = yield* Effect.try({
            try: () => result.columnNames(),
            catch: (cause) => sqlError(cause, "stream"),
          });
          return Stream.paginate(undefined, () =>
            lease.withPermit(
              call("fetch", async () => {
                const chunk = await result.fetchChunk();
                if (!chunk || chunk.rowCount === 0)
                  return [[], Option.none()] as const;
                const rows = rowObjects(names, chunk.getRows());
                return [
                  transform ? transform(rows) : rows,
                  Option.some(undefined),
                ] as const;
              }),
            ),
          );
        }),
      ),
  };
}

// Effect's SQL interpolation API has no DuckDB dialect. Its PostgreSQL
// interpolation rules match DuckDB's numbered parameters and quoted names.
const compiler = Statement.makeCompiler({
  dialect: "pg",
  placeholder: (index) => `$${index}`,
  onIdentifier: Statement.defaultEscape('"'),
  onRecordUpdate: (placeholders, alias, columns, values, returning) => [
    `(VALUES ${placeholders}) AS ${alias}${columns}${returning ? ` RETURNING ${returning[0]}` : ""}`,
    returning ? values.flat().concat(returning[1]) : values.flat(),
  ],
  onCustom: (fragment) => {
    throw new TypeError(`Unsupported DuckDB SQL fragment: ${fragment.kind}`);
  },
});

export const makeClient = (
  path = ":memory:",
  options?: Record<string, string>,
): Effect.Effect<SqlClient.SqlClient, SqlError, Scope.Scope> =>
  Effect.gen(function* () {
    const database = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          path === ":memory:"
            ? DuckDBInstance.create(path, options)
            : DuckDBInstance.fromCache(path, options),
        catch: (cause) => sqlError(cause, "open"),
      }),
      (instance) => Effect.sync(() => instance.closeSync()),
    );
    const connection = Effect.acquireRelease(
      Effect.tryPromise({
        try: () => database.connect(),
        catch: (cause) => sqlError(cause, "connect"),
      }),
      (connection) => Effect.sync(() => connection.disconnectSync()),
    );
    const client = yield* SqlClient.make({
      driver: "duckdb",
      compiler,
      spanAttributes: [["db.system.name", "duckdb"]],
      acquirer: Effect.map(connection, (native) => adapt(native, "statement")),
      transactionAcquirer: Effect.map(connection, (native) =>
        adapt(native, "reserved"),
      ),
    });
    const transaction = client.withTransaction;
    const withTransaction: SqlClient.SqlClient["withTransaction"] = (effect) =>
      Effect.flatMap(Effect.serviceOption(client.transactionService), (outer) =>
        Option.isSome(outer)
          ? Effect.fail(
              sqlError(
                "DuckDB does not support savepoints for nested transactions",
                "savepoint",
              ),
            )
          : transaction(effect),
      );
    return Object.assign(client, { withTransaction });
  }).pipe(Effect.provide(Reactivity.layer));

export const layer = (path = ":memory:", options?: Record<string, string>) =>
  Layer.effect(SqlClient.SqlClient, makeClient(path, options));

/** Scoped read-only compute for reports backed by inline fixtures. */
export const memory = Effect.map(makeClient(), (client) =>
  Compute.make(client, {
    database: "memory",
    target: {
      dialect: "duckdb",
      id: "memory",
      access: "read-only",
      capabilities: duckdbCapabilities,
      domains: [],
    },
  }),
);
