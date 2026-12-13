import { Compute, type Scalar } from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { Effect, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";
import { validPart, type Operator } from "./metric-view.js";
import { QueryFailed } from "./report.js";

type Report = {
  readonly input: Schema.Top;
  readonly rows: Schema.Top;
};
type Request<R extends Report> = { readonly payload: R["input"]["Type"] };

function failure(error: unknown) {
  if (error instanceof Compute.ExecutionError && error.reason === "Input")
    return HttpApiError.BadRequest.singleton;
  return isSqlError(error) && error.reason._tag === "AuthorizationError"
    ? new HttpApiError.Forbidden({})
    : QueryFailed.make({});
}

type Read<R extends Report, Services> = (
  input: R["input"]["Type"],
) => Effect.Effect<R["rows"]["Type"], unknown, Services>;

// A function accepting fewer arguments is normally assignable. A read
// that silently ignores a required report filter is not interchangeable.
type ReadInput<Args extends readonly unknown[]> = Args extends readonly []
  ? Record<never, never>
  : Exclude<Args[0], undefined>;

/** A prepared read owns its compute and already returns decoded domain rows. */
export function prepared<
  R extends Report,
  Services,
  All extends Read<R, Services>,
>(
  _report: R,
  read: { readonly all: All & Read<NoInfer<R>, Services> } & (ReadInput<
    Parameters<All>
  > extends R["input"]["Type"]
    ? unknown
    : never),
) {
  return ({ payload }: Request<R>) =>
    read.all(payload).pipe(Effect.mapError(failure));
}

/** Resolve SqlClient per request and decode driver rows before returning them. */
export function statement<R extends Report>(
  report: R,
  execute: (sql: SqlClient, input: R["input"]["Type"]) => Statement<unknown>,
) {
  const decode = Schema.decodeUnknownEffect<R["rows"]>(report.rows);
  return ({ payload }: Request<R>) =>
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
    readonly scalar: Scalar.Any;
  }[];
  readonly columns: Readonly<Record<string, Scalar.Any>>;
};
type MetricResult<
  S extends Selection,
  F extends S["columns"] = S["columns"],
> = Effect.Effect<
  ReadonlyArray<{ readonly [K in keyof F]: F[K]["schema"]["Type"] }>,
  ReturnType<typeof failure>,
  | SqlClient
  | F[keyof F]["schema"]["DecodingServices"]
  | S["filters"][number]["scalar"]["schema"]["EncodingServices"]
>;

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

function predicate<C extends Scalar.Any>(
  sql: SqlClient,
  column: string,
  op: Operator,
  scalar: C,
  value: unknown,
) {
  const bind = (item: unknown) =>
    Effect.map(Databricks.parameter(scalar, item), ({ type, value }) =>
      value === null ? null : sql`CAST(${value} AS ${sql.literal(type)})`,
    );
  return Effect.gen(function* () {
    if (op === "in") {
      if (!Array.isArray(value)) throw new TypeError("Expected a list filter");
      const list = yield* Effect.forEach(value, bind);
      const present = list.filter((item) => item !== null);
      if (!present.length) return sql`${sql(column)} IS NULL`;
      const matches = sql`${sql(column)} IN (${sql.csv(present)})`;
      return present.length === list.length
        ? matches
        : sql`(${matches} OR ${sql(column)} IS NULL)`;
    }
    const bound = yield* bind(value);
    if (bound === null) return sql`${sql(column)} IS NULL`;
    return sql`${sql(column)} ${sql.literal(comparisons[op])} ${bound}`;
  });
}

/** Bind a report to a Unity Catalog metric view. No request supplies an identifier. */
export function metric<
  Q extends Report & {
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
  const { dimensions, measures, columns: fields, filters } = query.selection;
  const columns = new Map(
    Object.entries<string | undefined>(options.columns ?? {}),
  );
  if (
    options.from.length !== 3 ||
    [...options.from, ...columns.values()].some(
      (part) => !part || !validPart(part),
    )
  )
    throw new TypeError(
      "Expected single-part catalog, schema, view and column names",
    );

  const from = options.from.join(".");
  const column = (key: string) => columns.get(key) ?? key;
  return ({ payload }: Request<Q>): MetricResult<Q["selection"]> =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const { filters: values, orderBy, limit = 100 }: MetricInput = payload;
      const select = [
        ...dimensions.map((key) => sql`${sql(column(key))} AS ${sql(key)}`),
        ...measures.map(
          (key) => sql`MEASURE(${sql(column(key))}) AS ${sql(key)}`,
        ),
      ];
      const supplied = new Map(Object.entries(values ?? {}));
      const predicates = [];
      for (const rule of filters) {
        if (supplied.has(rule.name)) {
          predicates.push(
            yield* predicate<Q["selection"]["filters"][number]["scalar"]>(
              sql,
              column(rule.field),
              rule.op,
              rule.scalar,
              supplied.get(rule.name),
            ),
          );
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
      const rows =
        yield* sql`SELECT ${sql.csv(select)} FROM ${sql(from)}${where}${sql.csv(" GROUP BY", group)}${sql.csv(" ORDER BY", order)} LIMIT CAST(${limit} AS INT)`;
      return yield* Effect.forEach(rows, (row) =>
        Databricks.decodeInlineRow<Q["selection"]["columns"]>(fields, row),
      );
    }).pipe(Effect.mapError(failure));
}
