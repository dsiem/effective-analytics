import { Effect, Schema } from "effect";
import type { Column, Expression, Fields, RelNode, Source } from "./ir.js";
import { isStatement, type Input, type Query, type Physical } from "./query.js";
import {
  fail,
  PlanningError,
  type Path,
  type BindingOrigin,
  type ParameterOrigin,
  type Cardinality,
} from "./planner-contracts.js";
import {
  ReadPlanner,
  aggregateFacts,
  sortOrder,
  outputOrder,
  type ProviderScope,
  type RelationFacts,
  type OtherRead,
} from "./read-planner.js";
import { evaluate, type Steps } from "./planner-traversal.js";
import { limitedCardinality, resolveColumn } from "./planner-facts.js";
import { resolveOperator } from "./scalar-operators.js";
import * as Scalar from "./scalar.js";
import { ExecutionError, invalid, parameterError } from "./sql-codec.js";
import { checkDepth, toBinary, type Message } from "./substrait/binary.js";
import * as Proto from "./substrait/schema.js";

type Profile = "datafusion-56";
type ClosedRead = Query<Fields, never, never>;
interface Target {
  readonly profile: Profile;
  readonly input: unknown;
  readonly sources: readonly {
    readonly source: Physical<Fields>;
    readonly name: string;
  }[];
}
export interface Options<Q extends ClosedRead> extends Target {
  readonly input: Input<Q>;
}

export interface Field {
  readonly name: string;
  readonly type: "i32" | "i64";
  readonly nullable: boolean;
}
export interface Artifact {
  readonly bytes: Uint8Array;
  readonly profile: Profile;
  readonly version: "0.85.0";
  readonly sources: readonly {
    readonly name: string;
    /** Pass this quoted identifier to DataFusion Python register_record_batches. */
    readonly registrationName: string;
    readonly fields: readonly Field[];
  }[];
  readonly output: readonly Field[];
  readonly explanation: {
    readonly bindings: readonly BindingOrigin[];
    readonly parameters: readonly ParameterOrigin[];
    readonly ordering: RelationFacts["order"];
    readonly cardinality: Cardinality;
  };
}

type Rel = Message<"Rel">;
type Expr = Message<"Expression">;
type Payload = { readonly rel: Rel };
type Planned = RelationFacts & Payload;
type NodeOf<K extends RelNode["_tag"]> = Extract<RelNode, { _tag: K }>;
type Argument = Extract<Expression, { _tag: "Literal" | "Param" }>;
const comparisons = {
  gt: "gt",
  gte: "gte",
  lt: "lt",
  lte: "lte",
  eq: "equal",
  ne: "not_equal",
} as const;
const isInt4 = Schema.is(Scalar.int4.schema);
const required = Proto.NULLABILITY_REQUIRED;
const nullable = Proto.NULLABILITY_NULLABLE;

function unsupported(path: Path, what: string): never {
  return fail(
    "UnsupportedFeature",
    path,
    `datafusion-56 does not support ${what}`,
  );
}
function nameCheck(name: string, path: Path) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 256 ||
    name.includes("\0") ||
    /[\uD800-\uDFFF]/u.test(name)
  )
    fail(
      "InvalidIdentifier",
      path,
      "Expected a nonempty UTF-8 name up to 256 code units",
    );
}
function builtin(c: Column, base: typeof Scalar.int4 | typeof Scalar.int8) {
  return (
    Scalar.isScalar(c) &&
    c.pureEncoder &&
    c.baseSchema === base.schema &&
    c.representation === base.sqlType &&
    c.sqlType === base.sqlType
  );
}
function describe(fields: Fields, path: Path, allowCount = true): Field[] {
  const entries = Object.entries(fields);
  if (!entries.length || entries.length > 512)
    unsupported(path, "schemas outside 1–512 columns");
  return entries.map(([name, c]) => {
    nameCheck(name, path);
    const type = builtin(c, Scalar.int4)
      ? "i32"
      : allowCount && builtin(c, Scalar.int8)
        ? "i64"
        : unsupported([...path, name], "this column type or codec");
    return { name, type, nullable: c.nullable };
  });
}
function field(index: number): Expr {
  return {
    selection: {
      directReference: { structField: { field: index } },
      rootReference: {},
    },
  };
}
function project(input: Rel, width: number, indices: number[]): Rel {
  return {
    project: {
      input,
      expressions: indices.map(field),
      common: { emit: { outputMapping: indices.map((_, i) => width + i) } },
    },
  };
}
function slot(expr: Expression, binder: symbol, fields: Fields, path: Path) {
  if (expr._tag !== "Column")
    return unsupported(path, `${expr._tag} in a column reference`);
  const { column } = resolveColumn(expr, [[binder, fields]], path);
  return { column, index: Object.keys(fields).indexOf(expr.name) };
}

class Exporter extends ReadPlanner<Payload> {
  private readonly sources: Artifact["sources"][number][] = [];
  private readonly args: Argument[] = [];
  private readonly setters: ((values: readonly (number | null)[]) => void)[] =
    [];
  private readonly urns = new Map<string, number>();
  private readonly functions = new Map<
    string,
    { name: string; extensionUrnReference: number; functionAnchor: number }
  >();

  constructor(private readonly options: Target) {
    super();
  }

  private reference(library: string, name: string) {
    const urn = "extension:io.substrait:functions_" + library;
    if (!this.urns.has(urn)) this.urns.set(urn, this.urns.size + 1);
    const key = urn + "/" + name;
    const prior = this.functions.get(key);
    if (prior) return prior.functionAnchor;
    const functionAnchor = this.functions.size + 1;
    this.functions.set(key, {
      name,
      functionAnchor,
      extensionUrnReference: this.urns.get(urn)!,
    });
    return functionAnchor;
  }

  protected *plan(
    node: RelNode,
    providers: ProviderScope,
    origin: Path,
  ): Steps<Planned> {
    const path = [...origin, node._tag];
    if (path.length > 32) unsupported(path, "plans deeper than 32 steps");
    return yield* this.lower(node, providers, path);
  }

  protected table(source: Source, path: Path): Payload {
    if (source.keys.length) unsupported(path, "unverified physical keys");
    const mappings = this.options.sources.filter((m) => m.source === source);
    const entry = mappings[0];
    if (
      !entry ||
      mappings.length !== 1 ||
      this.options.sources.some((m) => m !== entry && m.name === entry.name)
    )
      return fail(
        "IncompatibleSource",
        path,
        "Supply one unique registered batch name for this source",
      );
    const { name } = entry;
    nameCheck(name, path);
    const fields = describe(source.fields, path, false);
    // Registration parses SQL identifiers. Substrait reads a single literal component.
    const registrationName = '"' + name.replaceAll('"', '""') + '"';
    this.sources.push({ name, registrationName, fields });
    return {
      rel: {
        read: {
          namedTable: { names: [name] },
          baseSchema: {
            names: fields.map((f) => f.name),
            struct: {
              nullability: required,
              types: fields.map((f) => ({
                i32: { nullability: f.nullable ? nullable : required },
              })),
            },
          },
        },
      },
    };
  }

  protected bind(input: Planned, fields: Fields, path: Path): Payload {
    const names = Object.keys(input.fields);
    const indices = describe(fields, path).map((f) => {
      if (f.nullable !== input.fields[f.name]?.nullable)
        unsupported([...path, f.name], "widening provider nullability");
      return names.indexOf(f.name);
    });
    if (names.length === indices.length && indices.every((n, i) => n === i))
      return { rel: input.rel };
    return { rel: project(input.rel, names.length, indices) };
  }

  protected select(
    input: Planned,
    node: NodeOf<"Select">,
    path: Path,
  ): Payload {
    const indices = describe(node.fields, path).map(({ name }) => {
      const expr = node.projection[name]!;
      return slot(expr, node.binder, input.fields, [...path, name]).index;
    });
    return {
      rel: project(input.rel, Object.keys(input.fields).length, indices),
    };
  }
  // Fill literals only after the entire read has passed capability checks.
  private argument(arg: Argument, path: Path, limit = false): Expr {
    if (!builtin(arg.column, Scalar.int4) || (limit && arg.column.nullable))
      unsupported(path, "this argument type or codec");
    const index =
      arg._tag === "Param"
        ? this.parameterIndex(arg, path, this.args.length)
        : this.args.length;
    if (index === this.args.length) this.args.push(arg);
    // Reserve the deepest valid literal shape for the pre-binding depth check.
    const expr: Expr = {
      literal: arg.column.nullable
        ? { null: { i32: { nullability: nullable } } }
        : {},
    };
    this.setters.push((values) => {
      const value = values[index]!;
      if (limit) {
        if (value === null || value < 0) {
          const error = invalid("LIMIT must be a non-negative integer");
          throw arg._tag === "Param" ? parameterError(error, arg.name) : error;
        }
        expr.literal = { i64: BigInt(value) };
      } else if (value !== null) {
        expr.literal = { i32: value, nullable: arg.column.nullable };
      }
    });
    return expr;
  }

  protected filter(input: Planned, node: NodeOf<"Where">, path: Path): Payload {
    const expr = node.predicate;
    const origin = [...path, "predicate"];
    if (
      expr._tag !== "ScalarCall" ||
      !Object.hasOwn(comparisons, expr.operator)
    )
      return unsupported(
        origin,
        expr._tag === "ScalarCall" ? expr.operator : expr._tag,
      );
    const operator = expr.operator as keyof typeof comparisons;
    const operands = expr.args.map((arg, i) => {
      const at = [...origin, operator, String(i)];
      if (arg._tag === "Param" || arg._tag === "Literal")
        return { column: arg.column, value: this.argument(arg, at) };
      const { column, index } = slot(arg, node.binder, input.fields, at);
      if (column.sqlType !== "int4") unsupported(at, "non-int4 comparisons");
      return { column, value: field(index) };
    });
    const { column, issue } = resolveOperator(
      operator,
      operands.map((o) => o.column),
    );
    if (issue) fail("InvalidExpression", origin, issue);
    const condition: Expr = {
      scalarFunction: {
        functionReference: this.reference(
          "comparison",
          comparisons[operator] + ":any_any",
        ),
        arguments: operands.map(({ value }) => ({ value })),
        outputType: {
          bool: { nullability: column.nullable ? nullable : required },
        },
      },
    };
    return { rel: { filter: { input: input.rel, condition } } };
  }

  protected *lowerOperation(
    node: OtherRead,
    providers: ProviderScope,
    path: Path,
  ): Steps<Planned> {
    switch (node._tag) {
      case "Order": {
        const input = yield this.plan(node.input, providers, path);
        if (!node.order.length) return input;
        if (node.order.length > 512)
          unsupported(path, "more than 512 sort keys");
        const sorts = node.order.map(({ expression, direction }, i) => ({
          expr: field(
            slot(expression, node.binder, input.fields, [...path, String(i)])
              .index,
          ),
          direction:
            direction === "ASC"
              ? Proto.SORT_DIRECTION_ASC_NULLS_LAST
              : Proto.SORT_DIRECTION_DESC_NULLS_LAST,
        }));
        return {
          ...input,
          order: sortOrder(input, node),
          rel: { sort: { input: input.rel, sorts } },
        };
      }
      case "Take": {
        const input = yield this.plan(node.input, providers, path);
        if (node.limit._tag !== "Param" && node.limit._tag !== "Literal")
          return unsupported(path, "computed limits");
        const countExpr = this.argument(node.limit, [...path, "limit"], true);
        return {
          ...input,
          cardinality: limitedCardinality(input.cardinality, node.limit),
          rel: { fetch: { input: input.rel, countExpr } },
        };
      }
      case "Aggregate": {
        const input = yield this.plan(node.input, providers, path);
        return this.aggregate(input, node, path);
      }
      default:
        return unsupported(path, node._tag);
    }
  }

  private aggregate(
    input: Planned,
    node: NodeOf<"Aggregate">,
    path: Path,
  ): Planned {
    const groups = Object.entries(node.group);
    if (groups.length > 512) unsupported(path, "more than 512 grouping keys");
    const groupingExpressions = groups.map(([name, e]) =>
      field(slot(e, node.binder, input.fields, [...path, "group", name]).index),
    );
    const measures: Message<"AggregateRel.Measure">[] = [];
    const indices = describe(node.fields, path).map(({ name }) => {
      const at = [...path, name];
      const e = node.projection[name]!;
      if (e._tag === "Column")
        return slot(e, node.keyBinder, node.keyFields, at).index;
      if (
        e._tag !== "AggregateCall" ||
        e.name !== "count" ||
        e.scope !== node.aggregateScope
      )
        return unsupported(at, "aggregates other than count");
      const arg = e.argument;
      const args = arg
        ? [
            {
              value: field(
                slot(arg.expression, arg.binder, input.fields, at).index,
              ),
            },
          ]
        : [];
      const index = groups.length + measures.length;
      measures.push({
        measure: {
          functionReference: this.reference(
            "aggregate_generic",
            arg ? "count:any" : "count:",
          ),
          arguments: args,
          phase: Proto.AGGREGATION_PHASE_INITIAL_TO_RESULT,
          outputType: { i64: { nullability: required } },
        },
      });
      return index;
    });
    const rel: Rel = {
      aggregate: {
        input: input.rel,
        groupingExpressions,
        groupings: [{ expressionReferences: groups.map((_, i) => i) }],
        measures,
      },
    };
    return {
      rel: project(rel, groups.length + measures.length, indices),
      ...aggregateFacts(input, node),
    };
  }

  compile(node: RelNode): Artifact {
    const planned = evaluate(this.plan(node, this.rootScope, []));
    const output = describe(planned.fields, ["result"]);
    const plan: Message<"Plan"> = {
      version: { minorNumber: 85, producer: "@effective-analytics/query" },
      extensionUrns: Array.from(this.urns, ([urn, extensionUrnAnchor]) => ({
        urn,
        extensionUrnAnchor,
      })),
      extensions: Array.from(this.functions.values(), (extensionFunction) => ({
        extensionFunction,
      })),
      relations: [
        { root: { input: planned.rel, names: output.map((f) => f.name) } },
      ],
    };
    checkDepth(plan);
    const input = this.options.input;
    if (typeof input !== "object" || input === null)
      throw invalid("Parameters must be an object");
    const values = this.args.map((arg) => {
      const value =
        arg._tag === "Literal"
          ? arg.value
          : Object.hasOwn(input, arg.name)
            ? Reflect.get(input, arg.name)
            : undefined;
      if (isInt4(value) || (value === null && arg.column.nullable))
        return value;
      if (arg._tag === "Param")
        throw parameterError(
          invalid(`Invalid or missing parameter ${arg.name}`),
          arg.name,
        );
      throw invalid("Invalid int4 literal");
    });
    for (const set of this.setters) set(values);
    const bytes = toBinary(plan);

    return {
      bytes,
      profile: "datafusion-56",
      version: "0.85.0",
      sources: this.sources,
      output,
      explanation: {
        parameters: this.parameterOrigins(),
        bindings: this.bindings,
        cardinality: planned.cardinality,
        ordering: outputOrder(planned),
      },
    };
  }
}

/** Export a closed read. Bytes include bound values and must be treated as private. */
export function exportRead<Q extends ClosedRead>(
  query: Q,
  options: Options<NoInfer<Q>>,
): Effect.Effect<Artifact, PlanningError | ExecutionError>;
export function exportRead<F extends Fields, I, R>(
  query: Query<F, I, never, R>,
  options: Options<Query<F, NoInfer<I>, never, R>>,
): Effect.Effect<Artifact, PlanningError | ExecutionError>;
export function exportRead(
  query: ClosedRead,
  options: Target,
): Effect.Effect<Artifact, PlanningError | ExecutionError> {
  return Effect.try({
    try: () => {
      if (!isStatement(query) || query.kind !== "read")
        return unsupported(["statement"], "writes or unregistered queries");
      if (
        options?.profile !== "datafusion-56" ||
        !Array.isArray(options.sources) ||
        options.sources.some(
          (m) => !m || typeof m.name !== "string" || !m.source,
        )
      )
        return fail(
          "InvalidTarget",
          ["profile"],
          "Expected datafusion-56 with source mappings",
        );
      return new Exporter(options).compile(query.node);
    },
    catch: (error) => {
      if (error instanceof PlanningError || error instanceof ExecutionError)
        return error;
      throw error;
    },
  });
}
