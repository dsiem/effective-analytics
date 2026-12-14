import { Data, Effect, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { sqlJsonReport } from "./reports.js";

export const LocalRunId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("LocalRunId"),
);
export type LocalRunId = typeof LocalRunId.Type;

export class LocalRunNotFound extends Data.TaggedError("LocalRunNotFound")<{
  readonly message: string;
}> {}

export class LocalRunConflict extends Data.TaggedError("LocalRunConflict")<{
  readonly message: string;
}> {}

const LocalRunReference = Schema.Struct({ id: LocalRunId });

export const localRunSchema = <Input extends Schema.Top>(input: Input) =>
  Schema.Struct({ id: LocalRunId, input, completedAt: Schema.String });

interface RunTable {
  readonly schema: string;
  readonly name: string;
}

export const initializeTable = (sql: SqlClient, table: RunTable) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`CREATE SCHEMA IF NOT EXISTS ${sql(table.schema)}`;
      yield* sql`CREATE TABLE IF NOT EXISTS ${sql(table.schema)}.${sql(table.name)} (
      run_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      request_id uuid NOT NULL UNIQUE, input_json jsonb NOT NULL,
      report_json text NOT NULL, completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`;
    }),
  );

/** Run a bounded calculation inside the transaction that commits its inputs and report. */
export function make<
  Input,
  InputJson extends Schema.Json,
  Report,
  ReportJson extends Schema.Json,
  E,
  R,
>(
  sql: SqlClient,
  options: {
    readonly table: RunTable;
    readonly input: Schema.Codec<Input, InputJson>;
    readonly report: Schema.Codec<Report, ReportJson>;
    readonly calculate: (input: Input) => Effect.Effect<Report, E, R>;
  },
) {
  const target = sql`${sql(options.table.schema)}.${sql(options.table.name)}`;
  const run = localRunSchema(options.input);
  const columns = sql`run_id AS id, input_json AS input,
    to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "completedAt"`;
  const encodeInput = Schema.encodeEffect(Schema.fromJsonString(options.input));
  const encodeReport = Schema.encodeEffect(
    Schema.fromJsonString(options.report),
  );
  const findRequest = SqlSchema.findOneOption({
    Request: Schema.Struct({
      requestId: Schema.String,
      encoded: Schema.String,
    }),
    Result: Schema.Struct({ id: LocalRunId, matches: Schema.Boolean }),
    execute: ({ requestId, encoded }) => sql`SELECT run_id AS id,
        input_json = ${encoded}::jsonb AS matches FROM ${target} WHERE request_id=${requestId}::uuid`,
  });
  const submit = Effect.fn("localRuns.submit")(function* ({
    input,
    requestId,
  }: {
    readonly input: Input;
    readonly requestId: string;
  }) {
    const encoded = yield* encodeInput(input);
    // Serialize retries across transactions before doing any work for the request.
    yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${requestId}::uuid::text, 0))`;
    const existing = yield* findRequest({ requestId, encoded });
    if (Option.isSome(existing)) {
      if (!existing.value.matches)
        return yield* new LocalRunConflict({
          message:
            "This request ID already belongs to a run with different inputs.",
        });
      return { id: existing.value.id };
    }
    const report = yield* options.calculate(input);
    const json = yield* encodeReport(report);
    const [row] =
      yield* sql`INSERT INTO ${target} (request_id, input_json, report_json)
        VALUES (${requestId}::uuid, ${encoded}::jsonb, ${json}) RETURNING run_id AS id`;
    return yield* Schema.decodeUnknownEffect(LocalRunReference)(row);
  }, sql.withTransaction);
  const list = SqlSchema.findAll({
    Request: Schema.Void,
    Result: run,
    execute: () =>
      sql`SELECT ${columns} FROM ${target} ORDER BY completed_at DESC, run_id DESC LIMIT 10`,
  })(undefined);
  const notFound = () =>
    new LocalRunNotFound({
      message: "This local run could not be found.",
    });
  const findRun = SqlSchema.findOneOption({
    Request: LocalRunId,
    Result: run,
    execute: (id) => sql`SELECT ${columns} FROM ${target} WHERE run_id=${id}`,
  });
  const get = (id: LocalRunId) =>
    findRun(id).pipe(Effect.flatMap(Effect.fromOption(notFound)));
  const readReport = sqlJsonReport(sql, target, LocalRunId, options.report);
  const result = (id: LocalRunId) =>
    readReport(id).pipe(Effect.flatMap(Effect.fromOption(notFound)));
  return { submit, list, get, result };
}
