import { Data, Effect, Schema } from "effect";
import type { Column, Fields, SqlType, Wire } from "./ir.js";
import { encodeFixedDecimal, numericPattern } from "./numeric.js";
import type { Dialect } from "./planner-contracts.js";
import * as Scalar from "./scalar.js";
import { dialectName, sqlTypeName } from "./sql-dialect.js";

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

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const validSqlValue = (
  type: SqlType,
  nullable: boolean,
  value: unknown,
): value is SqlValue => {
  if (value === null) return nullable;
  switch (type) {
    case "date":
      return Schema.is(Scalar.date.schema)(value);
    case "timestamp":
      return Schema.is(Scalar.timestamp.schema)(value);
    case "double":
      return typeof value === "number" && Number.isFinite(value);
    case "text":
      return (
        typeof value === "string" &&
        !value.includes("\0") &&
        decoder.decode(encoder.encode(value)) === value
      );
    case "boolean":
      return typeof value === "boolean";
    case "int4":
      return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= -2147483648 &&
        value <= 2147483647
      );
    case "int8": {
      if (typeof value !== "string" || !/^-?\d+$/.test(value)) return false;
      const n = BigInt(value);
      return n >= -(2n ** 63n) && n <= 2n ** 63n - 1n;
    }
    case "numeric":
      return typeof value === "string" && numericPattern.test(value);
  }
};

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

export const decodeRow = (fields: Fields, row: unknown, readCell: ReadCell) =>
  Effect.gen(function* () {
    if (typeof row !== "object" || row === null)
      return yield* invalid(
        "Driver returned a non-object row",
        undefined,
        "Decode",
      );
    const entries: Array<readonly [string, unknown]> = [];
    for (const [name, column] of Object.entries(fields)) {
      const value: unknown = Reflect.get(row, name);
      if (!Object.hasOwn(row, name))
        return yield* invalid(
          `Missing result field ${name}`,
          undefined,
          "Decode",
        );
      const decoded = yield* Schema.decodeUnknownEffect(column.schema)(
        readCell(column.sqlType, value),
      ).pipe(
        Effect.mapError((cause) =>
          invalid(`Invalid result field ${name}`, cause, "Decode"),
        ),
      );
      entries.push([name, decoded]);
    }
    return Object.fromEntries(entries);
  });
