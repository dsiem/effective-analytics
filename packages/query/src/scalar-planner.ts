import {
  isMeasure,
  sumColumns,
  averageColumns,
  resolveOperator,
  operatorSql,
} from "./scalar-operators.js";
import { aggregateSql } from "./sql-dialect.js";
import { completed, evaluate, type Steps } from "./planner-traversal.js";
import { columnValue, type Columns, type Value } from "./sql-select.js";
import type { ColumnStorage, Expression, Fields } from "./ir.js";
import { fail, type Path, type Dialect } from "./planner-contracts.js";
import { fieldAt } from "./planner-facts.js";

export type Scope = readonly (readonly [
  binder: symbol,
  fields: Fields,
  mode?: "aggregate",
])[];
export type ValueSql<A = Value> = (...rows: (Columns | undefined)[]) => A;

interface ScalarSql<A = Value> extends ColumnStorage {
  readonly value: ValueSql<A>;
}
type ScalarPlan = ScalarSql<Steps<Value>>;

// DuckDB's exact decimal conversion needs a type witness for the whole
// fallback list. Collect the leaves before generating any conversions.
function fallbackValues(expression: Expression) {
  const pending = [expression];
  const values: Expression[] = [];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node._tag === "ScalarCall" && node.operator === "coalesce") {
      pending.push(node.args[1], node.args[0]);
    } else values.push(node);
  }
  return values;
}

export class ScalarPlanner {
  constructor(
    private readonly dialect: Dialect,
    private readonly argument: (
      expression: Extract<Expression, { _tag: "Param" | "Literal" }>,
      path: Path,
      nonnegative: boolean,
    ) => string,
  ) {}
  scalar(
    expression: Expression,
    scope: Scope,
    path: Path,
    nonnegative = false,
  ): ScalarSql {
    const plan = evaluate(
      this.planScalar(expression, scope, path, nonnegative),
    );
    return { ...plan, value: (...rows) => evaluate(plan.value(...rows)) };
  }

  private *planScalar(
    expression: Expression,
    scope: Scope,
    path: Path,
    nonnegative = false,
  ): Steps<ScalarPlan> {
    switch (expression._tag) {
      case "Column": {
        const index = scope.findIndex(
          ([binder, , mode]) =>
            mode !== "aggregate" && binder === expression.binder,
        );
        const row = scope[index];
        const column = row && fieldAt(row[1], expression.name);
        if (!column) {
          return fail(
            "ScopeEscape",
            path,
            `Column ${expression.name} is outside its legal binder scope`,
          );
        }
        return {
          value: (...rows) =>
            completed(columnValue(rows[index], expression.name, path)),
          sqlType: column.sqlType,
          nullable: column.nullable,
          representation: column.representation,
        };
      }
      case "AggregateCall":
        return yield* this.aggregateCall(expression, scope, path);
      case "Param":
      case "Literal": {
        const sql = this.argument(expression, path, nonnegative);
        return { ...expression.column, value: () => completed({ sql }) };
      }
      case "Reinterpret": {
        const input = yield this.planScalar(
          expression.expression,
          scope,
          [...path, "Reinterpret"],
          nonnegative,
        );
        const { sqlType, nullable, representation } = expression.column;
        if (input.sqlType !== sqlType || (input.nullable && !nullable)) {
          return fail(
            "InvalidExpression",
            path,
            "Reinterpreting a field requires the same SQL type and cannot narrow nullability",
          );
        }
        return { value: input.value, sqlType, nullable, representation };
      }
      case "ScalarCall": {
        const { operator } = expression;
        const operands: ScalarPlan[] = [];
        const args =
          this.dialect === "duckdb" && operator === "coalesce"
            ? fallbackValues(expression)
            : expression.args;
        for (const [index, arg] of args.entries()) {
          const origin =
            operator === "eq"
              ? [...path, index === 0 ? "Eq.left" : "Eq.right"]
              : [...path, operator, String(index)];
          operands.push(yield this.planScalar(arg, scope, origin));
        }
        const { issue, column: output } = resolveOperator(operator, operands);
        if (issue) return fail("InvalidExpression", path, issue);
        const { dialect } = this;
        return {
          ...output,
          value: function* (...rows) {
            const values: string[] = [];
            for (const operand of operands)
              values.push((yield operand.value(...rows)).sql);
            return {
              sql: operatorSql(operator, values, dialect, output.sqlType),
            };
          },
        };
      }
      case "IsNull": {
        const input = yield this.planScalar(expression.expression, scope, [
          ...path,
          "IsNull",
        ]);
        return {
          value: function* (...rows) {
            const value = yield input.value(...rows);
            return { sql: `(${value.sql} IS NULL)` };
          },
          sqlType: "boolean",
          representation: "boolean",
          nullable: false,
        };
      }
    }
  }

  private *aggregateCall(
    call: Extract<Expression, { _tag: "AggregateCall" }>,
    scope: Scope,
    path: Path,
  ): Steps<ScalarPlan> {
    const index = scope.findIndex(
      ([binder, , mode]) => mode === "aggregate" && binder === call.scope,
    );
    const entry = scope[index];
    if (!entry)
      return fail(
        "ScopeEscape",
        path,
        "Aggregate function is outside its group projection",
      );
    const argument =
      call.argument &&
      (yield this.planScalar(
        call.argument.expression,
        [[call.argument.binder, entry[1]]],
        [...path, call.name],
      ));
    const { dialect } = this;
    const value: ScalarPlan["value"] = function* (...rows) {
      const sql = argument ? (yield argument.value(rows[index])).sql : "*";
      return { sql: aggregateSql(dialect, call.name, sql, argument?.sqlType) };
    };
    switch (call.name) {
      case "count":
        return {
          value,
          sqlType: "int8",
          representation: "int8",
          nullable: false,
        };
      case "sum":
      case "avg": {
        if (!argument || !isMeasure(argument))
          return fail(
            "InvalidExpression",
            path,
            `${call.name} requires a canonical numeric argument`,
          );
        const output =
          call.name === "sum"
            ? sumColumns[argument.sqlType]
            : averageColumns[argument.sqlType];
        return { ...output, value };
      }
      case "min":
      case "max":
        if (!argument || argument.sqlType === "boolean")
          return fail(
            "InvalidExpression",
            path,
            `${call.name} requires an ordered argument`,
          );
        return { ...argument, value, nullable: true };
      default:
        return fail("InvalidExpression", path, "Unknown aggregate function");
    }
  }
}
