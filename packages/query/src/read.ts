import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/** An executable read returns decoded application rows in the caller's context. */
export interface Read<Input, Row, Error, Services = never> {
  readonly all: (
    input: Input,
  ) => Effect.Effect<readonly Row[], Error, Services>;
}

/** Resolve the SQL client on each execution. The row codec handles driver values. */
export function statement<
  Input extends Schema.Top,
  Fields extends Schema.Struct.Fields,
>(
  contract: { readonly payload: Input; readonly row: Schema.Struct<Fields> },
  execute: (sql: SqlClient, input: Input["Type"]) => Statement<unknown>,
) {
  if (!contract.row.ast.propertySignatures.length)
    throw new TypeError("Expected at least one declared row column");
  const validate = Schema.decodeUnknownEffect(
    Schema.toType<Input>(contract.payload),
    { onExcessProperty: "error" },
  );
  const decode = Schema.decodeUnknownEffect(Schema.Array(contract.row));
  return {
    all: (input: Input["Type"]) =>
      Effect.gen(function* () {
        const payload = yield* validate(input);
        const sql = yield* SqlClient;
        return yield* decode(yield* execute(sql, payload));
      }),
  };
}
