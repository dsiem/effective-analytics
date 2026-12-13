import { Effect, Redacted, Schema } from "effect";
import { DatabricksClient } from "@effective-analytics/databricks-sql";
import * as Reactivity from "effect/reactivity/Reactivity";

type Cell = string | null;

export const Submission = Schema.Struct({
  statement: Schema.String,
  parameters: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      type: Schema.String,
      value: Schema.NullOr(Schema.String),
    }),
  ),
});

/** Keep the real Databricks compiler, parameter binder and inline row decoder. */
export function warehouse(
  rows: ReadonlyArray<Record<string, Cell>>,
  status = 200,
  accessToken: DatabricksClient.DatabricksClientConfig["accessToken"] = Effect.succeed(
    Redacted.make("test-token"),
  ),
) {
  const calls: Array<typeof Submission.Type> = [];
  const columns = Object.keys(rows[0] ?? {});
  const sql = Effect.runSync(
    DatabricksClient.make({
      host: "https://workspace.example",
      warehouseId: "warehouse",
      accessToken,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        calls.push(Schema.decodeUnknownSync(Submission)(await request.json()));
        if (status !== 200) return new Response("private failure", { status });
        return Response.json({
          statement_id: "statement",
          status: { state: "SUCCEEDED" },
          manifest: {
            format: "JSON_ARRAY",
            total_chunk_count: 1,
            schema: {
              columns: columns.map((name) => ({ name, type_name: "STRING" })),
            },
          },
          result: {
            data_array: rows.map((row) => columns.map((key) => row[key])),
          },
        });
      },
    }).pipe(Effect.provide(Reactivity.layer)),
  );
  return { calls, sql };
}
