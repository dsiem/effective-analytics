import type { Schema } from "effect";
import { nullableField } from "./relational-fields.js";
import type * as IR from "./ir.js";
import * as Scalar from "./scalar.js";
import * as Operators from "./scalar-operators.js";
import {
  checked,
  register,
  type RequiredInput,
  type InputValue,
  type NoInputs,
  type SingleLiteral,
} from "./query-construction.js";

const expressionType: unique symbol = Symbol("Expression");
const expressions = new WeakSet<object>();
export interface Expr<C extends IR.Column = IR.Column, I = never, R = unknown> {
  readonly column: C;
  readonly node: IR.Expression;
  readonly [expressionType]:
    | { readonly input: (input: I) => void; readonly services: R }
    | undefined;
}
type ExprMeta<E extends Expr> = NonNullable<E[typeof expressionType]>;
export type ExprInput<E extends Expr> = RequiredInput<ExprMeta<E>["input"]>;
export type ExprServices<E extends Expr> = ExprMeta<E>["services"];
export type Columns<F extends IR.Fields> = {
  readonly [K in keyof F]: Expr<F[K], NoInputs, never>;
};
export type Selection = Readonly<Record<string, Expr>>;
export type Selected<F extends Selection> = {
  readonly [K in keyof F as IR.SqlFieldName<K>]: F[K]["column"];
};
function expr<C extends IR.Column, I, R>(
  column: C,
  node: IR.Expression,
): Expr<C, I, R> {
  return register(
    { column, node: Object.freeze(node), [expressionType]: undefined },
    expressions,
  );
}

export function columns<F extends IR.Fields>(
  fields: F,
  binder: symbol,
): Columns<F> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(fields).map(([name, column]) => [
        name,
        expr(column, { _tag: "Column", binder, name }),
      ]),
    ),
  ) as Columns<F>;
}

export function param<const Name extends string, C extends IR.Column>(
  name: Name,
  column: C,
): Expr<
  C,
  Readonly<Record<Name, InputValue<C>>>,
  C["schema"]["EncodingServices"]
> {
  if (!Scalar.isScalar(column))
    throw new TypeError("Expected a scalar descriptor");
  return expr(column, { _tag: "Param", name, id: Symbol(name), column });
}
export function literal<C extends IR.Column>(
  column: C,
  value: NoInfer<InputValue<C>>,
): Expr<C, NoInputs, C["schema"]["EncodingServices"]> {
  if (!Scalar.isScalar(column))
    throw new TypeError("Expected a scalar descriptor");
  return expr(column, { _tag: "Literal", column, value });
}
type DomainMismatch<
  A extends IR.Column,
  B extends IR.Column,
> = A extends IR.Column
  ? B extends IR.Column
    ? [NonNullable<IR.ColumnValue<A>>] extends [NonNullable<IR.ColumnValue<B>>]
      ? never
      : [NonNullable<IR.ColumnValue<B>>] extends [
            NonNullable<IR.ColumnValue<A>>,
          ]
        ? never
        : true
    : never
  : never;
type Comparable<A extends Expr, B extends Expr> = [
  | IR.StorageMismatch<A["column"], B["column"]>
  | DomainMismatch<A["column"], B["column"]>,
] extends [never]
  ? unknown
  : never;

type LiteralOperand = string | number | bigint | boolean | null;
type ComparisonOperand = Expr | LiteralOperand;
type LiteralCheck<A extends Expr, B extends ComparisonOperand> = [
  Exclude<B, Expr>,
] extends [InputValue<A["column"]>]
  ? unknown
  : never;
type ComparisonCheck<
  A extends Expr,
  B extends ComparisonOperand,
> = LiteralCheck<A, B> & Comparable<A, Extract<B, Expr>>;
type ComparisonColumn<
  A extends Expr,
  B extends ComparisonOperand,
> = Operators.BooleanResult<A["column"] | Extract<B, Expr>["column"]>;
type ComparisonResult<
  A extends Expr,
  B extends ComparisonOperand,
  C extends IR.Column = ComparisonColumn<A, B>,
> = Expr<
  C,
  ExprInput<A> & ExprInput<Extract<B, Expr>>,
  | ExprServices<A>
  | ExprServices<Extract<B, Expr>>
  | ([Exclude<B, Expr>] extends [never]
      ? never
      : A["column"]["schema"]["EncodingServices"])
>;

function comparisonOperand(anchor: Expr, value: ComparisonOperand): Expr {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "boolean"
  ) {
    return literal(checked(anchor, expressions).column, value);
  }
  return value;
}

export type Canonical<T extends IR.SqlType, N extends boolean = boolean> = Expr<
  {
    [K in T]: IR.Column & {
      readonly sqlType: K;
      readonly representation: K;
      readonly nullable: N;
    };
  }[T]
>;
type Numeric = Canonical<Operators.NumericType>;

type Operands<T extends readonly IR.Expression[]> = {
  readonly [K in keyof T]: Expr;
};
type CallArguments<Call extends IR.ScalarCall = IR.ScalarCall> =
  Call extends IR.ScalarCall
    ? [operator: Call["operator"], operands: Operands<Call["args"]>]
    : never;

export function nodeOf(value: Expr) {
  return checked(value, expressions).node;
}

function scalarNode(...[operator, args]: CallArguments): IR.ScalarCall {
  const _tag = "ScalarCall";
  switch (operator) {
    case "and":
    case "or":
      return { _tag, operator, args: args.map(nodeOf) };
    case "inList":
      return {
        _tag,
        operator,
        args: [nodeOf(args[0]), ...args.slice(1).map(nodeOf)],
      };
    case "isNull":
    case "not":
    case "dateOf":
    case "hour":
      return { _tag, operator, args: [nodeOf(args[0])] };
    case "between":
      return {
        _tag,
        operator,
        args: [nodeOf(args[0]), nodeOf(args[1]), nodeOf(args[2])],
      };
    default:
      return { _tag, operator, args: [nodeOf(args[0]), nodeOf(args[1])] };
  }
}

function scalarCall<C extends IR.Column, I, R>(
  ...call: CallArguments
): Expr<C, I, R> {
  const node = scalarNode(...call);
  Object.freeze(node.args);
  const output = Operators.resolveOperator(
    node.operator,
    call[1].map((value) => value.column),
  );
  return expr(output.column as C, node);
}

function comparison(operator: "eq" | "ne" | "lt" | "lte" | "gt" | "gte") {
  return function <A extends Expr, B extends ComparisonOperand>(
    left: A,
    right: B & NoInfer<ComparisonCheck<A, B>>,
  ): ComparisonResult<A, B> {
    return scalarCall(operator, [left, comparisonOperand(left, right)]);
  };
}
export const eq = comparison("eq");
export const ne = comparison("ne");
export const lt = comparison("lt");
export const lte = comparison("lte");
export const gt = comparison("gt");
export const gte = comparison("gte");

function logical(operator: "and" | "or") {
  return function <const E extends readonly Predicate[]>(
    ...operands: E
  ): Expr<
    Operators.BooleanResult<E[number]["column"]>,
    ExprInput<E[number]>,
    ExprServices<E[number]>
  > {
    return scalarCall(operator, operands);
  };
}
export const and = logical("and");
export const or = logical("or");
export function not<E extends Predicate>(
  value: E,
): Expr<Operators.BooleanResult<E["column"]>, ExprInput<E>, ExprServices<E>> {
  return scalarCall("not", [value]);
}

export function between<
  A extends Expr,
  B extends ComparisonOperand,
  C extends ComparisonOperand,
>(
  value: A,
  lower: B & NoInfer<ComparisonCheck<A, B>>,
  upper: C & NoInfer<ComparisonCheck<A, C>>,
): ComparisonResult<A, B | C> {
  return scalarCall("between", [
    value,
    comparisonOperand(value, lower),
    comparisonOperand(value, upper),
  ]);
}
export function inList<
  A extends Expr,
  const L extends readonly ComparisonOperand[],
>(
  value: A,
  options: L &
    NoInfer<{
      readonly [K in keyof L]: ComparisonCheck<A, L[K]>;
    }>,
): ComparisonResult<
  A,
  L[number],
  L["length"] extends 0 ? typeof Scalar.bool : ComparisonColumn<A, L[number]>
> {
  return scalarCall("inList", [
    value,
    ...options.map((option) => comparisonOperand(value, option)),
  ]);
}
export function like<
  A extends Canonical<"text">,
  B extends Canonical<"text"> | LiteralOperand,
>(value: A, pattern: B & NoInfer<LiteralCheck<A, B>>): ComparisonResult<A, B> {
  return scalarCall("like", [value, comparisonOperand(value, pattern)]);
}

function arithmetic(
  operator: "add" | "subtract" | "multiply" | "divide" | "mod",
) {
  return function <A extends Numeric, B extends Numeric>(
    left: A,
    right: B,
  ): Expr<
    Operators.NumericResult<A["column"], B["column"]>,
    ExprInput<A> & ExprInput<B>,
    ExprServices<A> | ExprServices<B>
  > {
    return scalarCall(operator, [left, right]);
  };
}
export const add = arithmetic("add");
export const subtract = arithmetic("subtract");
export const multiply = arithmetic("multiply");
export function divide<A extends Numeric, B extends Numeric>(
  left: A,
  right: B,
): Expr<
  Operators.NumericResult<A["column"], B["column"]>,
  ExprInput<A> & ExprInput<B>,
  ExprServices<A> | ExprServices<B>
>;
export function divide<
  A extends Canonical<"double">,
  B extends Canonical<"double">,
>(
  left: A,
  right: B,
): Expr<
  Operators.DoubleResult<A["column"] | B["column"]>,
  ExprInput<A> & ExprInput<B>,
  ExprServices<A> | ExprServices<B>
>;
export function divide<A extends Canonical<"double">>(
  left: A,
  right: number,
): Expr<Operators.DoubleResult<A["column"]>, ExprInput<A>, ExprServices<A>>;
export function divide(left: Expr, right: Expr | number): Expr {
  return scalarCall("divide", [
    left,
    typeof right === "number" ? literal(Scalar.double, right) : right,
  ]);
}
export const mod = arithmetic("mod");

export function dateOf<E extends Canonical<"timestamp">>(
  value: E,
): Expr<Operators.DateResult<E["column"]>, ExprInput<E>, ExprServices<E>> {
  return scalarCall("dateOf", [value]);
}

export function hour<E extends Canonical<"timestamp">>(
  value: E,
): Expr<Operators.IntResult<E["column"]>, ExprInput<E>, ExprServices<E>> {
  return scalarCall("hour", [value]);
}

export function timestampDiffSeconds<
  A extends Canonical<"timestamp">,
  B extends Canonical<"timestamp">,
>(
  start: A,
  end: B,
): Expr<
  Operators.DoubleResult<A["column"] | B["column"]>,
  ExprInput<A> & ExprInput<B>,
  ExprServices<A> | ExprServices<B>
> {
  return scalarCall("timestampDiffSeconds", [start, end]);
}

/** Keep the value only for true predicates. False and unknown yield SQL NULL. */
export function when<P extends Predicate, V extends Canonical<IR.SqlType>>(
  condition: P,
  value: V,
): Expr<
  Operators.WhenResult<V["column"]>,
  ExprInput<P> & ExprInput<V>,
  ExprServices<P> | ExprServices<V>
> {
  return scalarCall("when", [condition, value]);
}

type BuiltinOf<A extends Expr> =
  (typeof Scalar.builtins)[A["column"]["sqlType"]];
export function coalesce<
  A extends Canonical<IR.SqlType>,
  B extends Canonical<IR.SqlType>,
>(
  value: A,
  fallback: B &
    NoInfer<
      [IR.StorageMismatch<A["column"], B["column"]>] extends [never]
        ? unknown
        : never
    >,
): Expr<
  Operators.CoalesceResult<A["column"], B["column"]>,
  ExprInput<A> & ExprInput<B>,
  ExprServices<A> | ExprServices<B>
>;
export function coalesce<A extends Canonical<IR.SqlType>>(
  value: A,
  fallback: NoInfer<InputValue<BuiltinOf<A>>>,
): Expr<BuiltinOf<A>, ExprInput<A>, ExprServices<A>>;
export function coalesce(
  value: Expr,
  fallback: Expr | Exclude<LiteralOperand, null>,
): Expr {
  const column: IR.Column =
    Scalar.builtins[checked(value, expressions).column.sqlType];
  return scalarCall("coalesce", [
    value,
    typeof fallback === "object" ? fallback : literal(column, fallback),
  ]);
}

export function reinterpret<
  E extends Expr,
  C extends IR.Column & {
    readonly sqlType: NoInfer<SingleLiteral<E["column"]["sqlType"]>>;
    readonly nullable: true extends NoInfer<E["column"]["nullable"]>
      ? true
      : boolean;
  },
>(expression: E, destination: C): Expr<C, ExprInput<E>, ExprServices<E>> {
  if (!Scalar.isScalar(destination))
    throw new TypeError("Expected a scalar descriptor");
  return expr(destination, {
    _tag: "Reinterpret",
    expression: checked(expression, expressions).node,
    column: destination,
  });
}
export function isNull<A extends Expr>(
  value: A,
): Expr<typeof Scalar.bool, ExprInput<A>, ExprServices<A>> {
  return scalarCall("isNull", [value]);
}
export type Predicate = Canonical<"boolean">;

type OrderedScalar = Scalar.Scalar<
  Exclude<IR.SqlType, "boolean">,
  Schema.Top,
  boolean
>;
type AggregateSelector<F extends IR.Fields, E extends Expr> = (
  row: Columns<F>,
) => E;

export function aggregateRows<F extends IR.Fields>(fields: F, scope: symbol) {
  function argument<E extends Expr>(
    select: AggregateSelector<F, E>,
  ): { readonly column: E["column"]; readonly argument: IR.AggregateArgument } {
    const binder = Symbol("aggregate.row");
    const value = checked(select(columns(fields, binder)), expressions);
    return {
      column: value.column,
      argument: Object.freeze({ binder, expression: value.node }),
    };
  }
  function count(): Expr<typeof Scalar.int8, NoInputs, never>;
  function count<E extends Expr>(
    select: AggregateSelector<F, E>,
  ): Expr<typeof Scalar.int8, ExprInput<E>, ExprServices<E>>;
  function count<E extends Expr>(select?: AggregateSelector<F, E>): Expr {
    return expr(Scalar.int8, {
      _tag: "AggregateCall",
      scope,
      name: "count",
      ...(select !== undefined && { argument: argument(select).argument }),
    });
  }
  function countIf<P extends Predicate>(test: AggregateSelector<F, P>) {
    return count((row) => when(test(row), literal(Scalar.int4, 1)));
  }
  function measure<const M extends Record<Operators.Measure, IR.Column>>(
    name: "sum" | "avg",
    outputs: M,
  ) {
    return <E extends Canonical<Operators.Measure>>(
      select: AggregateSelector<F, E>,
    ) => {
      const value = argument(select);
      const type: E["column"]["sqlType"] = value.column.sqlType;
      return expr<M[E["column"]["sqlType"]], ExprInput<E>, ExprServices<E>>(
        outputs[type],
        {
          _tag: "AggregateCall",
          scope,
          name,
          argument: value.argument,
        },
      );
    };
  }
  const sum = measure("sum", Operators.sumColumns);
  const avg = measure("avg", Operators.averageColumns);
  function extremum(name: "min" | "max") {
    return <E extends Expr<OrderedScalar>>(select: AggregateSelector<F, E>) => {
      const value = argument(select);
      const output = nullableField(value.column);
      return expr<typeof output, ExprInput<E>, ExprServices<E>>(output, {
        _tag: "AggregateCall",
        scope,
        name,
        argument: value.argument,
      });
    };
  }
  return Object.freeze({
    count,
    countIf,
    sum,
    avg,
    min: extremum("min"),
    max: extremum("max"),
  });
}
