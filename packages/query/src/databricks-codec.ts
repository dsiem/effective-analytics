import { Effect } from "effect";
import { encodeValue, type ReadCell, type SqlValue } from "./sql-codec.js";
import { sqlTypeName } from "./sql-dialect.js";
import type * as Scalar from "./scalar.js";
export const inlineCell: ReadCell = (type, value) => {
  if (typeof value !== "string") return value;
  switch (type) {
    case "boolean":
      return value === "true" ? true : value === "false" ? false : value;
    case "int4":
      return /^-?\d+$/.test(value) ? Number(value) : value;
    case "double":
      return /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)
        ? Number(value)
        : value;
    case "text":
    case "int8":
    case "numeric":
    case "date":
    case "timestamp":
      return value;
    default: {
      const exhaustive: never = type;
      return exhaustive;
    }
  }
};

// Integral JS numbers bind as BIGINT. A large DOUBLE must reach the CAST
// as text so the warehouse binder doesn't reject it as an unsafe integer.
export function bindValue(value: SqlValue) {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    !Number.isSafeInteger(value)
    ? String(value)
    : value;
}

/** Encode a scalar for a named marker in CAST(:marker AS <type>). */
export function parameter<C extends Scalar.Any>(column: C, value: unknown) {
  return Effect.map(
    encodeValue(column, value, "spark", "parameter"),
    (encoded) => ({
      type: sqlTypeName("spark", column.sqlType),
      value: bindValue(encoded),
    }),
  );
}
