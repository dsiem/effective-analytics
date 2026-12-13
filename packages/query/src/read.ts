import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";
import { bindRead } from "./read-binding.js";
import { checkContract, type Contract } from "./read-contract.js";
export type { Contract } from "./read-contract.js";

/** An executable read returns decoded application rows in the caller's context. */
export interface Read<Input, Row, Error, Services = never> {
  readonly all: (
    input: Input,
  ) => Effect.Effect<readonly Row[], Error, Services>;
}

/** Acquire and execute in one fresh scope per call, under the caller's services. */
export function scoped<Input, Row, E, R, PrepareError, PrepareServices>(
  prepare: Effect.Effect<Read<Input, Row, E, R>, PrepareError, PrepareServices>,
) {
  return {
    all: (input: Input) =>
      Effect.scoped(Effect.flatMap(prepare, (read) => read.all(input))),
  };
}

/** Resolve the SQL client on each execution. The row codec handles driver values. */
export function sql<
  Input extends Schema.Top,
  Fields extends Schema.Struct.Fields,
>(
  contract: Contract<Input, Schema.Struct<Fields>>,
  execute: (sql: SqlClient, input: Input["Type"]) => Statement<unknown>,
) {
  checkContract(contract);
  const validate = Schema.decodeUnknownEffect(
    Schema.toType<Input>(contract.input),
    { onExcessProperty: "error" },
  );
  const decode = Schema.decodeUnknownEffect(Schema.Array(contract.row));
  return bindRead(contract, {
    all: (input: Input["Type"]) =>
      Effect.gen(function* () {
        const payload = yield* validate(input);
        const sql = yield* SqlClient;
        return yield* decode(yield* execute(sql, payload));
      }),
  });
}
