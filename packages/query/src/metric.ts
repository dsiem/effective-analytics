import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Databricks from "./databricks-codec.js";
import type * as Scalar from "./scalar.js";
import {
  type ExecutionError,
  invalid,
  parameterError,
  rowDecoder,
} from "./sql-codec.js";
import { bindRead } from "./read-binding.js";
import type { Contract } from "./read.js";
import type { RowOf } from "./ir.js";
import type { Operator } from "./metric-view.js";
import { nullsLast, validMetricPart } from "./sql-dialect.js";

type Selection = {
  readonly defaultLimit: number;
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
  ReadonlyArray<RowOf<F>>,
  ExecutionError | SqlError,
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
  const encode = (item: unknown) => Databricks.parameter(scalar, item);
  const bind = ({ type, value }: Effect.Success<ReturnType<typeof encode>>) =>
    value === null ? null : sql`CAST(${value} AS ${sql.literal(type)})`;
  return Effect.gen(function* () {
    if (op === "in") {
      if (!Array.isArray(value))
        return yield* invalid("Expected a list filter");
      const encoded = yield* Effect.forEach(value, encode);
      const unique = new Map(encoded.map((param) => [param.value, param]));
      const present = Array.from(unique.values(), bind).filter(
        (item) => item !== null,
      );
      if (!present.length) return sql`${sql(column)} IS NULL`;
      const matches = sql`${sql(column)} IN (${sql.csv(present)})`;
      return unique.has(null)
        ? sql`(${matches} OR ${sql(column)} IS NULL)`
        : matches;
    }
    const bound = bind(yield* encode(value));
    if (bound === null) return sql`${sql(column)} IS NULL`;
    return sql`${sql(column)} ${sql.literal(comparisons[op])} ${bound}`;
  });
}

/** Bind a report to a Unity Catalog metric view. No request supplies an identifier. */
export function metric<
  Q extends Contract<Schema.Top & { readonly Type: MetricInput }> & {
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
      (part) => !part || !validMetricPart(part),
    )
  )
    throw new TypeError(
      "Expected single-part catalog, schema, view and column names",
    );

  const from = options.from.join(".");
  const column = (key: string) => columns.get(key) ?? key;
  const validate = Schema.decodeUnknownEffect(Schema.toType(query.input), {
    onExcessProperty: "error",
  });
  const decode = rowDecoder<Q["selection"]["columns"]>(
    fields,
    Databricks.inlineCell,
  );
  const all = (input: Q["input"]["Type"]): MetricResult<Q["selection"]> =>
    Effect.gen(function* () {
      const payload = yield* validate(input).pipe(
        Effect.mapError((cause) => invalid("Invalid metric input", cause)),
      );
      const sql = yield* SqlClient;
      if (sql.driver !== "databricks")
        return yield* invalid(
          "Metric views require Databricks SQL",
          undefined,
          "WrongTarget",
        );
      const {
        filters: values,
        orderBy,
        limit = query.selection.defaultLimit,
      }: MetricInput = payload;
      const select = [
        ...dimensions.map((key) => sql`${sql(column(key))} AS ${sql(key)}`),
        ...measures.map(
          (key) => sql`MEASURE(${sql(column(key))}) AS ${sql(key)}`,
        ),
      ];
      const predicates = [];
      if (values) {
        for (const { name, field, op, scalar } of filters) {
          if (!Object.hasOwn(values, name)) continue;
          predicates.push(
            yield* predicate<Q["selection"]["filters"][number]["scalar"]>(
              sql,
              column(field),
              op,
              scalar,
              Reflect.get(values, name),
            ).pipe(
              Effect.mapError((error) =>
                parameterError(error, `filters.${name}`),
              ),
            ),
          );
        }
      }
      const where = predicates.length
        ? sql` WHERE ${sql.and(predicates)}`
        : sql``;
      const group = dimensions.map((key) => sql`${sql(column(key))}`);
      // Spark orders measures by alias. Append the grouping keys to break ties.
      const sort = (key: string, direction: "ASC" | "DESC") =>
        sql`${sql(key)} ${sql.literal(nullsLast(direction))}`;
      const order = dimensions
        .filter((key) => key !== orderBy?.field)
        .map((key) => sort(key, "ASC"));
      if (orderBy)
        order.unshift(
          sort(orderBy.field, orderBy.direction === "desc" ? "DESC" : "ASC"),
        );
      const rows =
        yield* sql`SELECT ${sql.csv(select)} FROM ${sql(from)}${where}${sql.csv(" GROUP BY", group)}${sql.csv(" ORDER BY", order)} LIMIT CAST(${limit} AS INT)`;
      return yield* Effect.forEach(rows, decode);
    });
  return bindRead(query, { all });
}
