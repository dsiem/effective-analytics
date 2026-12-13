import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";
import type { Filters, Operator } from "./metric-view.js";
import { QueryFailed } from "./query.js";

type Query = {
  readonly input: Schema.Top;
  readonly rows: Schema.Top;
};

function failure(error: unknown) {
  return isSqlError(error) && error.reason._tag === "AuthorizationError"
    ? new HttpApiError.Forbidden({})
    : QueryFailed.make({});
}

/** Resolve SqlClient in the request and decode driver rows before returning them. */
export function statement<Q extends Query>(
  query: Q,
  execute: (sql: SqlClient, input: Q["input"]["Type"]) => Statement<unknown>,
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
  readonly filters: Filters<string>;
};
type Column<S extends Selection> =
  | S["dimensions"][number]
  | S["measures"][number]
  | S["filters"][keyof S["filters"]]["field"];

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

function predicate(
  sql: SqlClient,
  column: string,
  op: Operator,
  value: unknown,
) {
  if (op === "in") {
    if (!Array.isArray(value) || !value.length)
      throw new TypeError("Expected a non-empty list filter");
    const present = value.filter((item) => item !== null);
    if (!present.length) return sql`${sql(column)} IS NULL`;
    const matches = sql.in(column, present);
    return present.length === value.length
      ? matches
      : sql`(${matches} OR ${sql(column)} IS NULL)`;
  }
  if (value === null) return sql`${sql(column)} IS NULL`;
  return sql`${sql(column)} ${sql.literal(comparisons[op])} ${value}`;
}

/** Bind an endpoint to a Unity Catalog metric view. No request supplies an identifier. */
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
  },
) {
  const { dimensions, measures, filters } = query.selection;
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

  const column = (key: string) => columns.get(key) ?? key;
  return statement(query, (sql, input) => {
    const { filters: values, orderBy, limit = 100 }: MetricInput = input;
    const select = [
      ...dimensions.map((key) => sql`${sql(column(key))} AS ${sql(key)}`),
      ...measures.map(
        (key) => sql`MEASURE(${sql(column(key))}) AS ${sql(key)}`,
      ),
    ];
    const supplied = new Map(Object.entries(values ?? {}));
    const predicates = Object.entries(filters).flatMap(
      ([name, { field, op }]) =>
        supplied.has(name)
          ? [predicate(sql, column(field), op, supplied.get(name))]
          : [],
    );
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
    return sql`SELECT ${sql.csv(select)} FROM ${sql(options.from.join("."))}${where}${sql.csv(" GROUP BY", group)}${sql.csv(" ORDER BY", order)} LIMIT CAST(${limit} AS INT)`;
  });
}
