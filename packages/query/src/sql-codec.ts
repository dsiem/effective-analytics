import { Data, Effect, Schema } from "effect";
import type { Column, Fields, RowOf, SqlType, Wire } from "./ir.js";
import { encodeFixedDecimal } from "./numeric.js";
import type { Dialect } from "./planner-contracts.js";
import * as Scalar from "./scalar.js";
import { dialectName, sqlTypeName, validSqlText } from "./sql-dialect.js";

export class ExecutionError extends Data.TaggedError("ExecutionError")<{
  readonly reason:
    | "Input"
    | "Decode"
    | "WrongTarget"
    | "Operation"
    | "SessionConflict";
  readonly message: string;
  /** Only present for failures encoding a named argument. */
  readonly parameter?: string;
  readonly cause?: unknown;
}> {}

export type SqlValue = Wire[SqlType] | null;

export const invalid = (
  message: string,
  cause?: unknown,
  reason: ExecutionError["reason"] = "Input",
) => new ExecutionError({ reason, message, cause });

export function parameterError(error: ExecutionError, parameter: string) {
  return new ExecutionError({
    reason: error.reason,
    message: error.message,
    cause: error.cause,
    parameter,
  });
}

const isInt8 = Schema.is(Scalar.int8.schema);
const wireChecks = {
  date: Schema.is(Scalar.date.schema),
  timestamp: Schema.is(Scalar.timestamp.schema),
  double: Schema.is(Scalar.double.schema),
  text: (value: unknown) => typeof value === "string" && validSqlText(value),
  boolean: Schema.is(Scalar.bool.schema),
  int4: Schema.is(Scalar.int4.schema),
  int8: (value: unknown) =>
    typeof value === "string" && /^-?\d+$/.test(value) && isInt8(BigInt(value)),
  numeric: Schema.is(Scalar.numeric.schema),
} satisfies Record<SqlType, (value: unknown) => boolean>;

function validSqlValue(
  type: SqlType,
  nullable: boolean,
  value: unknown,
): value is SqlValue {
  return value === null ? nullable : wireChecks[type](value);
}

export function encodeValue<C extends Column>(
  column: C,
  value: unknown,
  dialect: Dialect,
  label: string,
): Effect.Effect<SqlValue, ExecutionError, C["schema"]["EncodingServices"]> {
  return Effect.gen(function* () {
    const encoded = yield* Schema.encodeUnknownEffect<C["schema"]>(
      column.schema,
    )(value).pipe(
      Effect.mapError((cause) => invalid(`Invalid ${label}`, cause)),
    );
    if (!validSqlValue(column.sqlType, column.nullable, encoded))
      return yield* invalid("Encoded value is incompatible with its SQL type");
    if (
      dialect !== "postgres" &&
      column.sqlType === "numeric" &&
      typeof encoded === "string"
    ) {
      const decimal = encodeFixedDecimal(encoded, dialect);
      if (decimal === undefined)
        return yield* invalid(
          `Value must fit ${dialectName[dialect]} ${sqlTypeName(dialect, "numeric")} exactly`,
        );
      return decimal;
    }
    return encoded;
  });
}

export type ReadCell = (type: SqlType, value: unknown) => unknown;

export function rowDecoder<F extends Fields>(
  fields: F,
  readCell: ReadCell,
): (
  row: unknown,
) => Effect.Effect<
  RowOf<F>,
  ExecutionError,
  F[keyof F]["schema"]["DecodingServices"]
>;
export function rowDecoder(fields: Fields, readCell: ReadCell) {
  const columns = Object.entries(fields).map(([name, column]) => ({
    name,
    type: column.sqlType,
    decode: Schema.decodeUnknownEffect(column.schema),
  }));
  return (row: unknown) =>
    Effect.gen(function* () {
      if (typeof row !== "object" || row === null)
        return yield* invalid(
          "Driver returned a non-object row",
          undefined,
          "Decode",
        );
      const entries: Array<readonly [string, unknown]> = [];
      for (const { name, type, decode } of columns) {
        if (!Object.hasOwn(row, name))
          return yield* invalid(
            `Missing result field ${name}`,
            undefined,
            "Decode",
          );
        const decoded = yield* decode(
          readCell(type, Reflect.get(row, name)),
        ).pipe(
          Effect.mapError((cause) =>
            invalid(`Invalid result field ${name}`, cause, "Decode"),
          ),
        );
        entries.push([name, decoded]);
      }
      return Object.fromEntries(entries);
    });
}
