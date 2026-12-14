import { Schema, SchemaTransformation } from "effect";
import type { Column, Representation, SqlType, Wire } from "./ir.js";
import { atScale, numericPattern } from "./numeric.js";

const descriptorType: unique symbol = Symbol("Scalar");
const descriptors = new WeakSet<object>();
export interface Scalar<
  T extends SqlType,
  S extends Schema.Top,
  N extends boolean = false,
  Rep extends Representation = Representation,
> extends Column {
  readonly [descriptorType]: true;
  readonly baseSchema: Schema.Top;
  readonly representation: Rep;
  readonly sqlType: T;
  readonly schema: S;
  readonly nullable: N;
}

export type Any = Scalar<SqlType, Schema.Top, boolean>;

export function isScalar(value: unknown): value is Any {
  return typeof value === "object" && value !== null && descriptors.has(value);
}
function descriptor<
  const T extends SqlType,
  S extends Schema.Top,
  const N extends boolean,
  const Rep extends Representation,
>(
  sqlType: T,
  schema: S,
  nullable: N,
  representation: Rep,
  pureEncoder: boolean,
  baseSchema: Schema.Top = schema,
  sparkDecimal?: string,
): Scalar<T, S, N, Rep> {
  const column = Object.freeze({
    sqlType,
    representation,
    pureEncoder,
    schema,
    baseSchema,
    ...(sparkDecimal === undefined ? {} : { sparkDecimal }),
    nullable,
    [descriptorType]: true as const,
  });
  descriptors.add(column);
  return column;
}

export function make<
  const T extends SqlType,
  S extends Schema.Top & { readonly Encoded: NoInfer<Wire[T]> },
>(sqlType: T, schema: S): Scalar<T, S, false, symbol>;
export function make<
  const T extends SqlType,
  S extends Schema.Top & { readonly Encoded: NoInfer<Wire[T]> },
  const Rep extends NoInfer<T> | symbol,
>(sqlType: T, schema: S, representation: Rep): Scalar<T, S, false, Rep>;
export function make<T extends SqlType, S extends Schema.Top>(
  sqlType: T,
  schema: S,
  representation: T | symbol = Symbol(sqlType),
): Scalar<T, S> {
  if (
    !Object.hasOwn(builtins, sqlType) ||
    (typeof representation !== "symbol" && representation !== sqlType) ||
    !Schema.isSchema(schema)
  )
    throw new TypeError(
      "Expected a supported SQL scalar type and an Effect Schema",
    );
  return descriptor(sqlType, schema, false, representation, false);
}

export type Nullable<C extends Column> = C extends { readonly nullable: true }
  ? C
  : Scalar<
      C["sqlType"],
      | Schema.Union<readonly [Schema.Null, C["schema"]]>
      | (true extends C["nullable"] ? C["schema"] : never),
      true,
      C["representation"]
    >;

export function nullable<
  const T extends SqlType,
  S extends Schema.Top,
  const Rep extends Representation,
  C extends Scalar<T, S, boolean, Rep> = Scalar<T, S, boolean, Rep>,
>(column: C): Nullable<C>;
export function nullable(column: Scalar<SqlType, Schema.Top, boolean>) {
  if (!isScalar(column)) throw new TypeError("Expected a scalar descriptor");
  if (column.nullable) return column;
  return descriptor(
    column.sqlType,
    // SQL NULL takes precedence over a domain codec's fallback or sentinel.
    Schema.Union([Schema.Null, column.schema]),
    true,
    column.representation,
    column.pureEncoder,
    column.baseSchema,
    column.sparkDecimal,
  );
}

function builtin<
  const T extends SqlType,
  S extends Schema.Top & { readonly Encoded: NoInfer<Wire[T]> },
>(sqlType: T, schema: S) {
  return descriptor(sqlType, schema, false, sqlType, true);
}

export const text = builtin("text", Schema.String);
export const bool = builtin("boolean", Schema.Boolean);
export const int4 = builtin(
  "int4",
  Schema.Int.check(
    Schema.isBetween({ minimum: -2147483648, maximum: 2147483647 }),
  ),
);

export const int8 = builtin(
  "int8",
  Schema.BigIntFromString.check(
    Schema.isBetweenBigInt({ minimum: -(2n ** 63n), maximum: 2n ** 63n - 1n }),
  ),
);

export const numeric = builtin(
  "numeric",
  Schema.String.check(Schema.isPattern(numericPattern)),
);

/** An exact Spark source declaration. Numeric values still travel as decimal strings. */
export function sparkDecimal(precision: number, scale: number) {
  if (
    !Number.isInteger(precision) ||
    precision < 1 ||
    precision > 38 ||
    !Number.isInteger(scale) ||
    scale < 0 ||
    scale > precision
  ) {
    throw new RangeError(
      "Expected Spark DECIMAL precision 1–38 and scale 0–precision",
    );
  }
  const sql = `DECIMAL(${precision},${scale})`;
  const format = (value: string) => atScale(value, precision, scale);
  const decimal = Schema.String.check(
    Schema.makeFilter(
      (value) => format(value) !== undefined || "Expected an exact " + sql,
    ),
  );
  const schema = decimal.pipe(
    Schema.decodeTo(
      decimal,
      SchemaTransformation.transform({
        decode: (value) => format(value)!,
        encode: (value) => value,
      }),
    ),
  );
  return descriptor("numeric", schema, false, "numeric", true, schema, sql);
}

export const double = builtin("double", Schema.Finite);

const calendarDay = (day: string) =>
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) &&
  !day.startsWith("0000") &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;

export const date = builtin(
  "date",
  Schema.String.check(Schema.makeFilter(calendarDay)),
);

// A wall-clock value has no offset. Never round-trip it through a JS instant.
export const timestamp = builtin(
  "timestamp",
  Schema.String.check(
    Schema.isPattern(/^.{10} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?$/),
    Schema.makeFilter((value) => calendarDay(value.slice(0, 10))),
  ),
);

export const builtins = Object.freeze({
  text,
  int4,
  int8,
  numeric,
  boolean: bool,
  date,
  timestamp,
  double,
} satisfies Record<SqlType, Column>);
