import { Effect, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Expression } from "./index.js";

export function sqlJsonReport<Id extends number, Report>(
  sql: SqlClient,
  table: Expression,
  runId: Schema.Codec<Id, number>,
  report: Schema.Decoder<Report>,
) {
  const find = SqlSchema.findOneOption({
    Request: runId,
    Result: Schema.Struct({ report_json: Schema.fromJsonString(report) }),
    execute: (id) => sql`SELECT report_json FROM ${table}
      WHERE run_id = CAST(${String(id)} AS BIGINT) LIMIT 1`,
  });
  return (id: Id) =>
    find(id).pipe(Effect.map(Option.map((row) => row.report_json)));
}
