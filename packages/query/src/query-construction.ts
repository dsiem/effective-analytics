import type * as IR from "./ir.js";
export function checked<T extends object>(
  value: T,
  registry: WeakSet<object>,
): T {
  if (!registry.has(value))
    throw new TypeError(
      "Expected a value constructed by @effective-analytics/query",
    );
  return value;
}
export function register<T extends object>(
  value: T,
  registry: WeakSet<object>,
): Readonly<T> {
  registry.add(value);
  return Object.freeze(value);
}

export type RequiredInput<Inputs> = [Inputs] extends [never]
  ? NoInputs
  : [Inputs] extends [(input: infer I) => void]
    ? I
    : never;
export type InputValue<C extends IR.Column> = RequiredInput<
  C extends IR.Column ? (value: IR.ColumnValue<C>) => void : never
>;
export type NoInputs = Record<never, never>;
export type SingleLiteral<K extends PropertyKey, Whole = K> = K extends unknown
  ? [Whole] extends [K]
    ? {} extends Record<K, true>
      ? never
      : K
    : never
  : never;
