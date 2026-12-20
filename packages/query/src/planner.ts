import {
  ReadPlanner,
  aggregateFacts,
  sortOrder,
  outputOrder,
  type OtherRead,
  type ProviderScope,
  type RelationFacts,
} from "./read-planner.js";
import { ScalarPlanner, type ValueSql } from "./scalar-planner.js";
import { Result } from "effect";
import * as Scalar from "./scalar.js";
import {
  cast,
  dialectName,
  exactDuckDBDecimal,
  identifier,
  marker,
} from "./sql-dialect.js";
import { SharedDefinitions } from "./shared-definitions.js";
import { completed, evaluate, type Steps } from "./planner-traversal.js";
import {
  breakdownRows,
  columnValue,
  combineRows,
  distinctRows,
  filterRows,
  groupRows,
  joinRows,
  orderRows,
  projectRows,
  resultItems,
  references,
  scan,
  selectList,
  statement,
  takeRows,
  mapSelect,
  type BuildSelect,
  type Columns,
} from "./sql-select.js";
import type {
  Expression,
  Fields,
  Operation,
  Projection,
  RelNode,
  Source,
} from "./ir.js";
import {
  fail,
  PlanningError,
  singleDomainPolicy,
  type Capability,
  type CompiledQuery,
  type FeatureOrigin,
  type FixtureKey,
  type Path,
  type PlanOptions,
  type SqlTarget,
  type Dialect,
  type SourceAssumption,
  type SourceOrigin,
  type SqlArgument,
} from "./planner-contracts.js";
import {
  checkKeys,
  type Scope,
  dropExistence,
  fieldAt,
  joinKeys,
  joinCardinality,
  distinctFacts,
  setFacts,
  declaredKeys,
  explainKeys,
  limitedCardinality,
  projectKeys,
  upperOne,
} from "./planner-facts.js";
import {
  descriptorAccepts,
  joinProjectionFields,
  validateSetOperands,
} from "./relational-fields.js";

export {
  PlanningError,
  postgresCapabilities,
  sparkCapabilities,
  duckdbCapabilities,
} from "./planner-contracts.js";
export type {
  Capability,
  Cardinality,
  CompiledQuery,
  Explanation,
  FixtureKey,
  PlanningFailure,
  PlanOptions,
  PostgresTarget,
  SparkTarget,
  DuckDBTarget,
  SqlTarget,
  Dialect,
  SourceAssumption,
  SqlArgument,
} from "./planner-contracts.js";

type Param = Extract<Expression, { _tag: "Param" }>;
type Literal = Extract<Expression, { _tag: "Literal" }>;

interface RelationSql extends RelationFacts {
  // Bind slots and facts are fixed during planning. Build the SELECT once
  // every consumer is known, so a shared input can refer to its CTE.
  readonly build: BuildSelect;
}

type PlanningSteps = Steps<RelationSql>;

export function compile(
  operation: Operation,
  target: SqlTarget,
  options: PlanOptions = {},
): Result.Result<CompiledQuery, PlanningError> {
  try {
    return Result.succeed(
      new Compiler(target, operation).compile(singleDomainPolicy(options)),
    );
  } catch (error) {
    if (error instanceof PlanningError) {
      return Result.fail(error);
    }
    throw error;
  }
}

class Compiler extends ReadPlanner<{ readonly build: BuildSelect }> {
  private readonly arguments: SqlArgument[] = [];
  private readonly fixtureKeys: FixtureKey[] = [];
  private readonly sources: SourceAssumption[] = [];
  private readonly features: FeatureOrigin[] = [];
  private nextAlias = 0;
  private perUseOperations = 0;

  private readonly definitions = new SharedDefinitions<
    ProviderScope,
    RelationSql
  >();

  private readonly dialect: Dialect;
  private readonly scalars: ScalarPlanner;

  constructor(
    private readonly target: SqlTarget,
    private readonly operation: Operation,
  ) {
    super();
    if (!Object.hasOwn(dialectName, target.dialect))
      fail(
        "InvalidTarget",
        ["target", "dialect"],
        "Specify a supported SQL dialect",
      );
    this.dialect = target.dialect;
    this.scalars = new ScalarPlanner(this.dialect, this.argument.bind(this));
  }

  compile(requestedSingleDomain: boolean): CompiledQuery {
    const { operation } = this;
    const singleDomain = requestedSingleDomain || operation._tag === "Insert";
    const relation =
      operation._tag === "Insert"
        ? this.insert(operation)
        : this.read(evaluate(this.plan(operation, this.rootScope, [])));

    if (
      singleDomain &&
      new Set(this.sources.map(({ domain }) => domain)).size > 1
    ) {
      fail(
        "MultipleSourceDomains",
        [operation._tag],
        "This statement requires a single source domain",
      );
    }

    const { sql, origins } = this.definitions.finish(
      relation.statement,
      this.alias,
    );
    return {
      sql,
      arguments: this.arguments,
      fields: operation.fields,
      sources: this.sources,
      fixtureKeys: this.fixtureKeys,
      explanation: {
        target: this.target.id,
        dialect: this.dialect,
        operation: operation._tag === "Insert" ? "insert" : "read",
        singleDomain,
        definitions: origins,
        sources: this.sources.map(
          ({ fields: _fields, keys: _keys, ...origin }) => origin,
        ),
        features: this.features,
        bindings: this.bindings,
        parameters: this.parameterOrigins(),
        keys: explainKeys(relation.keys, relation.fields),
        cardinality: relation.cardinality,
        ordering: outputOrder(relation),
      },
    };
  }

  private readonly alias = (): string => `q${this.nextAlias++}`;

  private require(capability: Capability, path: Path): void {
    const configured: readonly Capability[] = this.target.capabilities;
    if (
      !configured.includes(capability) ||
      (this.dialect === "spark" && capability === "returning")
    ) {
      fail(
        "UnsupportedFeature",
        path,
        `Target ${this.target.id} does not support ${capability}`,
      );
    }
    this.features.push({ capability, path });
  }

  private source(
    source: Source,
    access: SourceOrigin["access"],
    path: Path,
  ): string {
    const [schema, table] = source.table;
    if (
      source.table.length !== 2 ||
      schema === undefined ||
      table === undefined
    ) {
      fail(
        "InvalidIdentifier",
        path,
        "Physical tables require exactly a schema and table name",
      );
    }

    const domains = this.target.domains.filter(
      ({ domain }) => domain === source.domain,
    );
    const binding = domains[0];
    if (domains.length !== 1 || !binding || binding.database.length === 0) {
      fail(
        "IncompatibleSource",
        path,
        `Target ${this.target.id} has no unambiguous ${this.dialect === "spark" ? "Spark catalog" : "database"} for source domain ${source.domain}`,
      );
    }

    if (access === "write") checkKeys(source.keys, source.fields, path);
    // A row policy can be volatile even when the visible query uses only built-ins.
    this.perUseOperations++;
    this.sources.push({
      domain: source.domain,
      database: binding.database,
      table: [schema, table],
      access,
      path,
      fields: source.fields,
      keys: source.keys,
    });
    const parts =
      this.dialect === "postgres"
        ? [schema, table]
        : [binding.database, schema, table];
    return parts.map((name) => identifier(this.dialect, name, path)).join(".");
  }

  private argument(
    expression: Param | Literal,
    path: Path,
    nonnegative = false,
  ): string {
    let index = this.arguments.length;
    if (expression._tag === "Literal" && !expression.column.pureEncoder)
      this.perUseOperations++;
    if (expression._tag === "Param")
      index = this.parameterIndex(expression, path, index);
    if (index === this.arguments.length || nonnegative) {
      this.arguments[index] = { ...expression, nonnegative };
    }
    return marker(this.dialect, index, expression.column.sqlType, path);
  }

  private predicate(
    expression: Expression,
    scope: Scope,
    path: Path,
  ): ValueSql {
    const predicate = this.scalars.scalar(expression, scope, path);
    if (
      predicate.sqlType !== "boolean" ||
      predicate.representation !== "boolean"
    ) {
      fail(
        "InvalidExpression",
        path,
        "A query predicate must use the SQL boolean representation",
      );
    }
    return predicate.value;
  }

  private projections(
    fields: Fields,
    projection: Projection,
    scope: Scope,
    path: Path,
  ): (...rows: Columns[]) => Columns {
    const values = Object.entries(projection).map(([field, expression]) => {
      const origin = [...path, field];
      const result = this.scalars.scalar(expression, scope, origin);
      const expected = fieldAt(fields, field);
      if (!expected || !descriptorAccepts(expected, result)) {
        fail(
          "InvalidExpression",
          origin,
          `Projection ${field} does not match its SQL output descriptor`,
        );
      }
      return [field, result.value] as const;
    });
    return (...rows) =>
      new Map(values.map(([field, value]) => [field, value(...rows)]));
  }

  private read(relation: RelationSql) {
    return {
      ...relation,
      statement: () => {
        const query = evaluate(relation.build());
        return statement(
          query,
          resultItems(this.dialect, relation.fields, query.columns, ["result"]),
        );
      },
    };
  }

  protected *plan(
    node: RelNode,
    providers: ProviderScope,
    origin: Path,
  ): PlanningSteps {
    const path = [...origin, node._tag];
    const cached = this.definitions.lookup(node, providers, path);
    if (cached) return cached;
    const before = this.perUseOperations;
    const result = yield* this.lower(node, providers, path);
    if (this.perUseOperations !== before) return result;
    return this.definitions.remember(node, providers, path, result);
  }

  protected *lowerOperation(
    node: OtherRead,
    providers: ProviderScope,
    path: Path,
  ): PlanningSteps {
    const fields = node.fields;
    switch (node._tag) {
      case "Values":
        return this.values(node, path);
      case "Join":
        return yield* this.join(node, providers, path);
      case "Distinct": {
        this.require("distinct", path);
        const input = yield this.plan(node.input, providers, path);
        return {
          fields,
          order: "none",
          ...distinctFacts(fields, input),
          build: mapSelect(input.build, (query) =>
            distinctRows(query, fields, this.alias),
          ),
        };
      }
      case "Set": {
        this.require(node.operator, path);
        const left = yield this.plan(node.left, providers, [...path, "left"]);
        const right = yield this.plan(node.right, providers, [
          ...path,
          "right",
        ]);
        const issue = validateSetOperands(
          node.operator,
          left.fields,
          right.fields,
        );
        if (issue) fail("InvalidSetOperation", path, issue);
        return {
          fields,
          order: "none",
          ...setFacts(node.operator, fields, left, right),
          build: () =>
            combineRows(
              node.operator,
              fields,
              left.build,
              right.build,
              this.alias,
            ),
        };
      }
      case "Breakdowns": {
        this.require("aggregate", path);
        const input = yield this.plan(node.input, providers, path);
        const group = this.projections(
          fields,
          node.group,
          [[node.binder, input.fields]],
          path,
        );
        const measures = this.projections(
          fields,
          node.projection,
          [[node.aggregateScope, input.fields, "aggregate"]],
          path,
        );
        const sets = node.sets.map(({ label, keys }) => ({
          keys,
          label: this.argument(
            { _tag: "Literal", column: Scalar.text, value: label },
            path,
          ),
        }));
        return {
          fields,
          order: "none",
          keys: declaredKeys([]),
          cardinality:
            input.cardinality === "zero"
              ? sets.some((s) => !s.keys.length)
                ? "exactly-one"
                : "zero"
              : "unbounded",
          build: mapSelect(input.build, (query) =>
            breakdownRows(query, group, measures, sets, this.alias),
          ),
        };
      }
      case "Aggregate":
        return yield* this.aggregate(node, providers, path);
      case "Order": {
        this.require("order", path);
        const input = yield this.plan(node.input, providers, path);
        if (!node.order.length) return input;
        const scope: Scope = [[node.binder, input.fields]];
        const sorts = node.order.map(({ expression, direction }, index) => ({
          value: this.scalars.scalar(expression, scope, [
            ...path,
            String(index),
          ]).value,
          direction,
        }));
        return {
          ...input,
          order: sortOrder(input, node),
          build: mapSelect(input.build, (query) =>
            orderRows(query, sorts, this.alias),
          ),
        };
      }
      case "Take": {
        this.require("take", path);
        const input = yield this.plan(node.input, providers, path);
        const limit = this.limit(node.limit, [...path, "limit"]);
        // Separate unordered or tied limits may choose different subsets.
        if (!upperOne(input.cardinality) && input.order !== "total")
          this.perUseOperations++;
        return {
          ...input,
          build: mapSelect(input.build, (query) =>
            takeRows(query, limit, this.alias),
          ),
          cardinality: limitedCardinality(input.cardinality, node.limit),
        };
      }
    }
  }

  private limit(expression: Expression, path: Path): string {
    const limit = this.scalars.scalar(expression, [], path, true);
    if (
      limit.nullable ||
      limit.representation !== limit.sqlType ||
      (limit.sqlType !== "int4" && limit.sqlType !== "int8")
    ) {
      return fail(
        "InvalidExpression",
        path,
        "LIMIT requires a non-nullable integer",
      );
    }
    const value = limit.value().sql;
    return this.dialect === "spark" && limit.sqlType === "int8"
      ? cast("spark", value, "int4", path)
      : value;
  }

  protected bind(input: RelationSql, fields: Fields, origin: Path) {
    return {
      build: mapSelect(input.build, (query) => {
        const names = Object.keys(fields);
        if (names.length === query.columns.size) return query;
        return projectRows(
          query,
          (columns) =>
            new Map(
              names.map((field) => [
                field,
                columnValue(columns, field, origin),
              ]),
            ),
          this.alias,
        );
      }),
    };
  }

  protected filter(
    input: RelationSql,
    node: Extract<RelNode, { _tag: "Where" }>,
    path: Path,
  ) {
    const condition = this.predicate(
      node.predicate,
      [[node.binder, input.fields]],
      [...path, "predicate"],
    );
    return {
      build: mapSelect(input.build, (query) =>
        filterRows(query, condition, this.alias),
      ),
    };
  }
  protected select(
    input: RelationSql,
    node: Extract<RelNode, { _tag: "Select" }>,
    path: Path,
  ) {
    const projection = this.projections(
      node.fields,
      node.projection,
      [[node.binder, input.fields]],
      path,
    );
    return {
      build: mapSelect(input.build, (query) =>
        projectRows(query, projection, this.alias),
      ),
    };
  }

  private tableColumns(fields: Fields, alias: string, path: Path): Columns {
    return new Map(
      Object.entries(fields).map(([name, column]) => {
        const label = identifier(this.dialect, name, [...path, name]);
        const sql = `${alias}.${label}`;
        return [
          name,
          this.dialect === "duckdb" && column.sqlType === "text"
            ? { sql: `(${sql} COLLATE "binary")` }
            : { sql, label },
        ];
      }),
    );
  }

  protected table(source: Source, path: Path) {
    const table = this.source(source, "read", path);
    const fields = source.fields;
    return {
      build: () => {
        const alias = this.alias();
        return completed(
          scan(
            this.dialect,
            `${table} ${alias}`,
            this.tableColumns(fields, alias, path),
          ),
        );
      },
    };
  }

  private values(
    node: Extract<RelNode, { _tag: "Values" }>,
    path: Path,
  ): RelationSql {
    this.require("values", path);
    checkKeys(node.keys, node.fields, path);
    const entries = Object.entries(node.fields);
    const keyRows = node.keys.map(() => Array<readonly number[]>());
    const rows = node.rows.map((row, index) => {
      const rowPath = [...path, String(index)];
      const rowArguments = new Map<string, number>();
      const values = entries.map(([name, column]) => {
        if (!Object.hasOwn(row, name)) {
          fail(
            "InvalidFixture",
            [...rowPath, name],
            `Fixture row does not contain field ${name}`,
          );
        }
        rowArguments.set(name, this.arguments.length);
        return this.argument({ _tag: "Literal", value: row[name], column }, [
          ...rowPath,
          name,
        ]);
      });

      for (const [keyIndex, key] of node.keys.entries()) {
        const argumentsForKey = key.map((field) => {
          const index = rowArguments.get(field);
          if (index === undefined) {
            fail(
              "InvalidFixture",
              [...rowPath, field],
              `Fixture key field ${field} is absent`,
            );
          }
          return index;
        });
        keyRows[keyIndex]?.push(argumentsForKey);
      }

      return `(${values.length ? values.join(", ") : "1"})`;
    });

    for (const [index, fields] of node.keys.entries()) {
      this.fixtureKeys.push({ fields, rows: keyRows[index] ?? [], path });
    }

    const labels = new Map(entries.map(([name], index) => [name, `c${index}`]));
    const names = labels.size ? [...labels.values()].join(", ") : "unit";
    const empty = entries.map(([name, { sqlType }]) =>
      cast(this.dialect, "NULL", sqlType, [...path, name]),
    );
    const source = rows.length
      ? `VALUES ${rows.join(", ")}`
      : `SELECT ${selectList(empty)} WHERE FALSE`;
    return {
      build: () => {
        const alias = this.alias();
        return completed(
          scan(
            this.dialect,
            `(${source}) ${alias}(${names})`,
            references(alias, labels),
          ),
        );
      },
      fields: node.fields,
      order: "none",
      keys: declaredKeys(node.keys),
      cardinality:
        rows.length === 0
          ? "zero"
          : rows.length === 1
            ? "exactly-one"
            : "unbounded",
    };
  }

  private *join(
    node: Extract<RelNode, { _tag: "Join" }>,
    providers: ProviderScope,
    path: Path,
  ): PlanningSteps {
    this.require(node.kind === "inner" ? "join" : "outerJoin", path);
    const left = yield this.plan(node.left, providers, [...path, "left"]);
    const right = yield this.plan(node.right, providers, [...path, "right"]);
    const scope: Scope = [
      [node.leftBinder, left.fields],
      [node.rightBinder, right.fields],
    ];
    const predicate = this.predicate(node.on, scope, [...path, "on"]);
    const [leftFields, rightFields] = joinProjectionFields(
      node.kind,
      left.fields,
      right.fields,
    );
    const projection = this.projections(
      node.fields,
      node.projection,
      [
        [node.leftBinder, leftFields],
        [node.rightBinder, rightFields],
      ],
      path,
    );
    return {
      build: () =>
        joinRows(
          node.kind,
          left.build,
          right.build,
          predicate,
          projection,
          this.alias,
        ),
      fields: node.fields,
      order: "none",
      keys: joinKeys(node, left, right),
      cardinality: joinCardinality(node, left, right),
    };
  }

  private *aggregate(
    node: Extract<RelNode, { _tag: "Aggregate" }>,
    providers: ProviderScope,
    path: Path,
  ): PlanningSteps {
    this.require("aggregate", path);
    const input = yield this.plan(node.input, providers, path);
    const group = this.projections(
      node.keyFields,
      node.group,
      [[node.binder, input.fields]],
      [...path, "group"],
    );
    const projection = this.projections(
      node.fields,
      node.projection,
      [
        [node.keyBinder, node.keyFields],
        [node.aggregateScope, input.fields, "aggregate"],
      ],
      path,
    );
    return {
      build: mapSelect(input.build, (query) =>
        groupRows(query, group, projection, this.alias),
      ),
      ...aggregateFacts(input, node),
    };
  }

  private insert(
    operation: Extract<Operation, { _tag: "Insert" }>,
  ): RelationFacts & { readonly statement: (clauses: string[]) => string } {
    const path = ["Insert"];
    if (this.target.access !== "read-write") {
      fail("ReadOnlyTarget", path, `Target ${this.target.id} is read-only`);
    }
    this.require("insert", path);
    const table = this.source(operation.target, "write", [...path, "target"]);
    const input = evaluate(
      this.plan(operation.input, this.rootScope, [...path, "input"]),
    );
    const fields = operation.target.fields;
    const keys = Object.keys(input.fields);
    if (keys.length === 0) {
      fail(
        "InvalidInsert",
        path,
        "INSERT SELECT requires at least one input field",
      );
    }
    const targetNames = keys.map((name) => {
      const expected = fieldAt(fields, name);
      const actual = fieldAt(input.fields, name);
      if (!expected || !actual || !descriptorAccepts(expected, actual)) {
        fail(
          "InvalidInsert",
          [...path, name],
          `Insert input field ${name} does not match the target storage representation or nullability`,
        );
      }
      return identifier(this.dialect, name, [...path, name]);
    });
    const insert = (target: string) => {
      const query = evaluate(input.build());
      const items = keys.map((name, index) => {
        const value = columnValue(query.columns, name, path).sql;
        return this.dialect === "duckdb" && fields[name]?.sqlType === "numeric"
          ? exactDuckDBDecimal(
              value,
              `(SELECT ${targetNames[index]} FROM ${table} LIMIT 0)`,
            )
          : value;
      });
      return `INSERT INTO ${target} (${targetNames.join(", ")}) ${statement(query, items)}`;
    };
    const base = { fields: operation.fields, order: "none" as const };
    const returning = operation.returning;
    if (!returning) {
      return {
        ...base,
        statement: () => insert(table),
        keys: declaredKeys([]),
        cardinality: "zero",
      };
    }

    const returningPath = [...path, "RETURNING"];
    this.require("returning", returningPath);
    const scope: Scope = [[returning.binder, fields]];
    const output = this.projections(
      operation.fields,
      returning.projection,
      scope,
      returningPath,
    );
    return {
      ...base,
      statement: (clauses) => {
        const alias = this.alias();
        const columns = this.tableColumns(fields, alias, returningPath);
        const items = resultItems(
          this.dialect,
          operation.fields,
          output(columns),
          returningPath,
        );
        if (this.dialect === "duckdb") {
          // A DuckDB RETURNING clause cannot bind parameters. Its outer SELECT can.
          clauses.push(`${alias} AS (${insert(table)} RETURNING *)`);
          return `SELECT ${selectList(items)} FROM ${alias}`;
        }
        return `${insert(`${table} AS ${alias}`)} RETURNING ${selectList(items)}`;
      },
      keys: projectKeys(
        declaredKeys(operation.target.keys),
        returning.binder,
        returning.projection,
      ),
      cardinality: dropExistence(input.cardinality),
    };
  }
}
