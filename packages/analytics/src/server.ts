import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";
import type { Operator } from "./metric-view.js";
import { QueryFailed } from "./query.js";

type Query = {
  readonly input: Schema.Top;
  readonly rows: Schema.Top;
};

function failure(
  error: SqlError | Schema.SchemaError | HttpApiError.BadRequest,
) {
  if (error instanceof HttpApiError.BadRequest) return error;
  return isSqlError(error) && error.reason._tag === "AuthorizationError"
    ? new HttpApiError.Forbidden({})
    : QueryFailed.make({});
}

/** Resolve SqlClient in the request and decode driver rows before returning them. */
export function statement<Q extends Query>(
  query: Q,
  execute: (sql: SqlClient, input: Q["input"]["Type"]) => Statement<unknown>,
) {
  return handler(query, execute);
}

function handler<Q extends Query>(
  query: Q,
  execute: (
    sql: SqlClient,
    input: Q["input"]["Type"],
  ) => Effect.Effect<readonly unknown[], SqlError | HttpApiError.BadRequest>,
) {
  const decode = Schema.decodeUnknownEffect<Q["rows"]>(query.rows);
  return ({ payload }: { readonly payload: Q["input"]["Type"] }) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      return yield* decode(yield* execute(sql, payload));
    }).pipe(Effect.mapError(failure));
}

type Selection = {
  readonly dimensions: readonly string[];
  readonly measures: readonly string[];
  readonly filters: readonly {
    readonly name: string;
    readonly field: string;
    readonly op: Operator;
  }[];
  readonly filterDimensions: Readonly<Record<string, Schema.Top>>;
};
type Column<S extends Selection> =
  | S["dimensions"][number]
  | S["measures"][number]
  | S["filters"][number]["field"];

type MetricInput = {
  readonly filters?: object;
  readonly orderBy?: {
    readonly field: string;
    readonly direction: "asc" | "desc";
  };
  readonly limit?: number;
};

const comparisons = {
  eq: "=",
  gte: ">=",
  lte: "<=",
  gt: ">",
  lt: "<",
} as const;

const Parameter = Schema.Union([
  Schema.String,
  Schema.Boolean,
  Schema.Finite.check(
    Schema.makeFilter((n) => !Number.isInteger(n) || Number.isSafeInteger(n)),
  ),
  Schema.BigInt.check(
    Schema.isBetweenBigInt({ minimum: -(2n ** 63n), maximum: 2n ** 63n - 1n }),
  ),
  Schema.Date.check(
    Schema.makeFilter((date) => Number.isFinite(date.getTime())),
  ),
]);
const isParameter = Schema.is(Parameter);

type Conversions<D extends Selection["filterDimensions"]> = {
  readonly [K in keyof D]: (
    value: NonNullable<D[K]["Type"]>,
  ) => typeof Parameter.Type;
};

function bind<
  D extends Selection["filterDimensions"],
  K extends keyof D & string,
>(dimensions: D, conversions: Conversions<D> | undefined, field: K) {
  const convert = conversions?.[field];
  const dimension = dimensions[field];
  if (
    !dimension ||
    !convert ||
    !conversions ||
    !Object.hasOwn(conversions, field)
  )
    throw new TypeError(`Missing parameter for ${field}`);
  const accepts = Schema.is(dimension);
  return (value: unknown) => {
    if (value === null) return Effect.succeed(null);
    if (!accepts(value) || value === undefined)
      return Effect.fail(HttpApiError.BadRequest.singleton);
    const parameter = convert(value);
    return isParameter(parameter)
      ? Effect.succeed(parameter)
      : Effect.fail(HttpApiError.BadRequest.singleton);
  };
}

function predicate(
  sql: SqlClient,
  rule: {
    readonly column: string;
    readonly op: Operator;
    readonly parameter: ReturnType<typeof bind>;
  },
  value: unknown,
) {
  const { column, op, parameter } = rule;
  return Effect.gen(function* () {
    if (op === "in") {
      if (!Array.isArray(value))
        return yield* HttpApiError.BadRequest.singleton;
      const list = yield* Effect.forEach(value, parameter);
      const present = list.filter((item) => item !== null);
      if (!present.length) return sql`${sql(column)} IS NULL`;
      const matches = sql.in(column, present);
      return present.length === list.length
        ? matches
        : sql`(${matches} OR ${sql(column)} IS NULL)`;
    }
    const bound = yield* parameter(value);
    if (bound === null) return sql`${sql(column)} IS NULL`;
    return sql`${sql(column)} ${sql.literal(comparisons[op])} ${bound}`;
  });
}

/** Bind a report to a Unity Catalog metric view. No request supplies an identifier. */
export function metric<
  Q extends Query & {
    readonly input: { readonly Type: MetricInput };
    readonly selection: Selection;
  },
>(
  query: Q,
  options: {
    readonly from: readonly [catalog: string, schema: string, view: string];
    readonly columns?: Partial<Record<Column<Q["selection"]>, string>>;
  } & (keyof Q["selection"]["filterDimensions"] extends never
    ? { readonly parameters?: never }
    : { readonly parameters: Conversions<Q["selection"]["filterDimensions"]> }),
) {
  const { dimensions, measures, filters, filterDimensions }: Q["selection"] =
    query.selection;
  const columns = new Map(
    Object.entries<string | undefined>(options.columns ?? {}),
  );
  if (
    options.from.length !== 3 ||
    [...options.from, ...columns.values()].some(
      (part) => !part?.trim() || part.includes("."),
    )
  )
    throw new TypeError(
      "Expected single-part catalog, schema, view and column names",
    );

  const from = options.from.join(".");
  const column = (key: string) => columns.get(key) ?? key;
  const rules = filters.map(({ name, field, op }) => ({
    name,
    column: column(field),
    op,
    parameter: bind(filterDimensions, options.parameters, field),
  }));
  return handler(query, (sql, input) =>
    Effect.gen(function* () {
      const { filters: values, orderBy, limit = 100 }: MetricInput = input;
      const select = [
        ...dimensions.map((key) => sql`${sql(column(key))} AS ${sql(key)}`),
        ...measures.map(
          (key) => sql`MEASURE(${sql(column(key))}) AS ${sql(key)}`,
        ),
      ];
      const supplied = new Map(Object.entries(values ?? {}));
      const predicates = [];
      for (const rule of rules) {
        if (supplied.has(rule.name)) {
          predicates.push(yield* predicate(sql, rule, supplied.get(rule.name)));
        }
      }
      const where = predicates.length
        ? sql` WHERE ${sql.and(predicates)}`
        : sql``;
      const group = dimensions.map((key) => sql`${sql(column(key))}`);
      // Spark orders measures by alias. Append the grouping keys to break ties.
      const order = dimensions
        .filter((key) => key !== orderBy?.field)
        .map((key) => sql`${sql(key)} ASC`);
      if (orderBy)
        order.unshift(
          orderBy.direction === "desc"
            ? sql`${sql(orderBy.field)} DESC`
            : sql`${sql(orderBy.field)} ASC`,
        );
      return yield* sql`SELECT ${sql.csv(select)} FROM ${sql(from)}${where}${sql.csv(" GROUP BY", group)}${sql.csv(" ORDER BY", order)} LIMIT CAST(${limit} AS INT)`;
    }),
  );
}
