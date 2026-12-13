import { Data, Effect } from "effect";
import { bindPrepared, type Bound } from "./read-binding.js";
import {
  compile,
  PlanningError,
  type CompiledQuery,
  type Explanation,
  type PlanOptions,
  type SqlTarget,
  type SourceAssumption,
} from "./planner.js";
import type { CatalogError } from "./catalog.js";
import type { Fields } from "./ir.js";
import { numericKey } from "./numeric.js";
import {
  ExecutionError,
  invalid,
  parameterError,
  encodeValue,
  rowDecoder,
  type SqlValue,
  type ReadCell,
} from "./sql-codec.js";
import {
  isStatement,
  type Command,
  type Input,
  type Query,
  type Returning,
  type Row,
  type Services,
  type Statement,
} from "./query.js";

export class CardinalityError extends Data.TaggedError("CardinalityError")<{
  readonly actual: number;
}> {}

export function decodeExactlyOne<A, E, R>(
  rows: readonly object[],
  decodeRow: (row: unknown) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | CardinalityError, R> {
  return rows.length === 1
    ? decodeRow(rows[0])
    : Effect.fail(new CardinalityError({ actual: rows.length }));
}

declare const planBrand: unique symbol;
declare const targetBrand: unique symbol;
export interface TargetPlan<
  Q extends Statement,
  Target extends string,
  Info extends object,
> {
  readonly [planBrand]: Q;
  readonly [targetBrand]: (target: Target) => Target;
  readonly kind: Q["kind"];
  readonly sql: string;
  readonly explanation: Explanation &
    Info & {
      readonly access: SqlTarget["access"];
    };
}
export type ClosedStatement = Statement<Fields, never, never>;
type ClosedRead = Query<Fields, never, never>;
type RunInput<Q extends ClosedRead> = keyof Input<Q> extends never
  ? [input?: Input<Q>]
  : [input: Input<Q>];

type PlanStatement<
  Target extends string,
  Info extends object,
  E,
  S extends Statement,
> = <Q extends S>(
  query: Q,
  options?: PlanOptions,
) => Effect.Effect<
  TargetPlan<Q, Target, Info>,
  PlanningError | CatalogError | E
>;

export interface Prepared<
  Q extends ClosedRead,
  Target extends string,
  Info extends object,
  E,
> extends Bound {
  readonly plan: TargetPlan<Q, Target, Info>;
  readonly all: (
    ...args: RunInput<Q>
  ) => Effect.Effect<ReadonlyArray<Row<Q>>, ExecutionError | E, Services<Q>>;
  readonly exactlyOne: (
    ...args: RunInput<Q>
  ) => Effect.Effect<
    Row<Q>,
    CardinalityError | ExecutionError | E,
    Services<Q>
  >;
}

export type Named<S> = Extract<keyof S, string | number>;

// JS records expose own enumerable string keys (including numeric property names).
// TypeScript cannot retain the per-key result of a heterogeneous traversal.
export function planRecord<
  S extends Record<string, ClosedStatement>,
  Target extends string,
  Info extends object,
  E,
>(
  statements: S,
  plan: PlanStatement<Target, Info, E, ClosedStatement>,
  options?: PlanOptions,
) {
  return Effect.map(
    Effect.forEach(Object.entries(statements), ([key, statement]) =>
      Effect.map(plan(statement, options), (value) => [key, value] as const),
    ),
    (entries) =>
      Object.fromEntries(entries) as {
        [K in Named<S>]: TargetPlan<S[K], Target, Info>;
      },
  );
}

export interface Operations<
  Target extends string,
  Info extends object,
  E,
  Supported extends Statement = Query | Command,
> {
  /** Bind each named read to its plan and owning compute once. */
  readonly prepare: <S extends Record<string, ClosedRead>>(
    reports: S,
    options?: PlanOptions,
  ) => Effect.Effect<
    { [K in Named<S>]: Prepared<S[K], Target, Info, E> },
    PlanningError | CatalogError | E
  >;
  readonly plan: PlanStatement<
    Target,
    Info,
    E,
    Extract<ClosedStatement, Supported>
  >;
  readonly planDynamic: PlanStatement<Target, Info, E, Statement>;
  readonly run: {
    <Q extends ClosedRead>(
      query: Q,
      ...args: RunInput<NoInfer<Q>>
    ): Effect.Effect<
      ReadonlyArray<Row<Q>>,
      PlanningError | CatalogError | ExecutionError | E,
      Services<Q>
    >;
    // Infer inputs directly when TypeScript contextually types an inline Q.provide.
    <F extends Fields, I, R>(
      query: Query<F, I, never, R>,
      ...args: RunInput<Query<F, NoInfer<I>, never, R>>
    ): Effect.Effect<
      ReadonlyArray<Row<Query<F, I, never, R>>>,
      PlanningError | CatalogError | ExecutionError | E,
      Services<Query<F, I, never, R>>
    >;
  };
  readonly execute: <Q extends Extract<Supported, Query | Returning>>(
    plan: TargetPlan<Q, Target, Info>,
    input: NoInfer<Input<Q>>,
  ) => Effect.Effect<ReadonlyArray<Row<Q>>, ExecutionError | E, Services<Q>>;
  readonly exactlyOne: <Q extends Extract<Supported, Query | Returning>>(
    plan: TargetPlan<Q, Target, Info>,
    input: NoInfer<Input<Q>>,
  ) => Effect.Effect<
    Row<Q>,
    CardinalityError | ExecutionError | E,
    Services<Q>
  >;
  readonly write: <Q extends Command>(
    plan: TargetPlan<Q, Target, Info>,
    input: NoInfer<Input<Q>>,
  ) => Effect.Effect<void, ExecutionError | E, Services<Q>>;
}

const encode = (compiled: CompiledQuery, input: unknown) =>
  Effect.gen(function* () {
    if (typeof input !== "object" || input === null)
      return yield* invalid("Parameters must be an object");
    const { dialect } = compiled.explanation;
    const values = yield* Effect.forEach(compiled.arguments, (arg) => {
      if (arg._tag === "Param" && !Object.hasOwn(input, arg.name))
        return Effect.fail(invalid(`Missing parameter ${arg.name}`));
      const value =
        arg._tag === "Param" ? Reflect.get(input, arg.name) : arg.value;
      return encodeValue(
        arg.column,
        value,
        dialect,
        arg._tag === "Param" ? `parameter ${arg.name}` : "literal",
      ).pipe(
        Effect.flatMap((encoded) => {
          if (
            dialect === "spark" &&
            arg.nonnegative &&
            Number(encoded) > 2147483647
          ) {
            return Effect.fail(
              invalid("Spark LIMIT must fit a signed 32-bit integer"),
            );
          }
          if (arg.nonnegative && Number(encoded) < 0) {
            return Effect.fail(invalid("LIMIT must be a non-negative integer"));
          }
          return Effect.succeed(encoded);
        }),
        Effect.mapError((error) =>
          arg._tag === "Param" ? parameterError(error, arg.name) : error,
        ),
      );
    });
    for (const key of compiled.fixtureKeys) {
      const seen = new Set<string>();
      for (const indices of key.rows) {
        const tuple = indices.map((index) => {
          const value = values[index];
          const type = compiled.arguments[index]?.column.sqlType;
          if (typeof value !== "string") return value;
          if (type === "int8") return BigInt(value).toString();
          if (type === "numeric") return numericKey(value);
          if (type === "timestamp" && value.includes("."))
            return value.replace(/0+$/, "").replace(/\.$/, "");
          return value;
        });
        if (tuple.some((value) => value === undefined || value === null)) {
          return yield* invalid("Fixture key contains null or missing value");
        }
        const fingerprint = JSON.stringify(tuple);
        if (seen.has(fingerprint))
          return yield* invalid(
            `Duplicate fixture key: ${key.fields.join(", ")}`,
          );
        seen.add(fingerprint);
      }
    }
    return values;
  });

function freezeExplanation<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeExplanation(child);
    Object.freeze(value);
  }
  return value;
}

export function makePlans<
  const Id extends string,
  const Target extends SqlTarget,
  const Metadata extends object,
  E,
>(
  configured: Target & { readonly id: Id },
  metadata: Metadata,
  validate: (sources: readonly SourceAssumption[]) => Effect.Effect<void, E>,
  readCell: ReadCell = (_, value) => value,
) {
  type Info = Metadata & { readonly dialect: Target["dialect"] };
  const target = {
    ...configured,
    domains: configured.domains.map((domain) => ({ ...domain })),
    capabilities: [...configured.capabilities],
  };
  const plans = new WeakMap<
    object,
    {
      readonly compiled: CompiledQuery;
      readonly decode: ReturnType<typeof rowDecoder>;
    }
  >();
  // The instance registry is heterogeneous. Its private plan key restores the
  // row codec and service types checked when this specific plan was compiled.
  const checked = <Q extends Statement>(
    plan: TargetPlan<Q, Id, Info>,
    ...kinds: readonly Statement["kind"][]
  ) => {
    const program = plans.get(plan);
    if (!program)
      return Effect.fail(
        invalid(
          "Plan belongs to a different compute instance. Execute it on the instance that planned it, or plan the query again here.",
          undefined,
          "WrongTarget",
        ),
      );
    if (!kinds.includes(plan.kind))
      return Effect.fail(
        invalid(
          `Cannot use a ${plan.kind} plan for this operation`,
          undefined,
          "Operation",
        ),
      );
    const { compiled, decode } = program;
    return Effect.succeed({
      sql: compiled.sql,
      encode: (input: unknown) =>
        encode(compiled, input) as Effect.Effect<
          ReadonlyArray<SqlValue>,
          ExecutionError,
          Services<Q>
        >,
      decode: (row: unknown) =>
        decode(row) as Effect.Effect<Row<Q>, ExecutionError, Services<Q>>,
    });
  };
  const planWith =
    (check: typeof validate) =>
    <Q extends Statement>(query: Q, options?: PlanOptions) =>
      Effect.gen(function* () {
        if (!isStatement(query))
          return yield* new PlanningError({
            reason: "InvalidExpression",
            path: [],
            message: "Query was not created by this package",
          });
        const compiled = yield* Effect.fromResult(
          compile(query.node, target, options),
        );
        yield* check(compiled.sources);
        const plan = Object.freeze({
          kind: query.kind,
          sql: compiled.sql,
          explanation: freezeExplanation({
            ...compiled.explanation,
            ...metadata,
            access: target.access,
          }),
        }) as TargetPlan<Q, Id, Info>;
        plans.set(plan, {
          compiled,
          decode: rowDecoder(compiled.fields, readCell),
        });
        return plan;
      });
  const prepare = <DriverError>(
    planner: () => PlanStatement<Id, Info, DriverError, ClosedStatement>,
    execute: <Q extends ClosedRead>(
      plan: TargetPlan<Q, Id, Info>,
      input: unknown,
    ) => Effect.Effect<
      ReadonlyArray<Row<Q>>,
      ExecutionError | DriverError,
      Services<Q>
    >,
    exactlyOne: <Q extends ClosedRead>(
      plan: TargetPlan<Q, Id, Info>,
      input: unknown,
    ) => Effect.Effect<
      Row<Q>,
      CardinalityError | ExecutionError | DriverError,
      Services<Q>
    >,
  ) => {
    return <S extends Record<string, ClosedRead>>(
      reports: S,
      options?: PlanOptions,
    ) =>
      Effect.gen(function* () {
        const planRead = planner();
        const prepared = yield* Effect.forEach(
          Object.entries(reports),
          ([name, report]) => {
            if (!isStatement(report) || report.kind !== "read")
              return Effect.fail(
                new PlanningError({
                  reason: "InvalidExpression",
                  path: [],
                  message: `Expected a read query for ${name}`,
                }),
              );
            return Effect.map(
              planRead(report, options),
              (
                plan,
              ): readonly [
                string,
                Prepared<ClosedRead, Id, Info, DriverError>,
              ] => [
                name,
                bindPrepared(report.node, plans.get(plan)!.compiled.arguments, {
                  plan,
                  all: (input: unknown = {}) => execute(plan, input),
                  exactlyOne: (input: unknown = {}) => exactlyOne(plan, input),
                }),
              ],
            );
          },
        );
        return Object.fromEntries(prepared) as {
          [K in Named<S>]: Prepared<S[K], Id, Info, DriverError>;
        };
      });
  };

  return {
    prepare,
    checked,
    planDynamic: planWith(validate),
    planWith,
  };
}
