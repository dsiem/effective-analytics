import { Config, Effect, Option, Redacted, Schema, Struct } from "effect";
import { lakehouse, type ProxyHeaders } from "@effective-analytics/lakehouse";
import {
  Compute,
  Provider,
  Q,
  Scalar,
  duckdbCapabilities,
} from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { DatabricksClient } from "@effective-analytics/databricks-sql";

const Orders = Q.relation("Orders", {
  o_orderdate: Scalar.nullable(Scalar.date),
  o_orderpriority: Scalar.nullable(Scalar.text),
  o_orderstatus: Scalar.nullable(Scalar.text),
});

const status = Q.param("status", Scalar.text);
const selected = Q.where(Q.from(Orders), (order) =>
  Q.and(
    Q.between(
      order.o_orderdate,
      Q.param("from", Scalar.date),
      Q.param("to", Scalar.date),
    ),
    Q.or(Q.eq(status, "all"), Q.eq(order.o_orderstatus, status)),
  ),
);
const report = Q.groupCount(
  selected,
  (order) => ({
    priority: order.o_orderpriority,
    status: order.o_orderstatus,
  }),
  "orders",
);

export const statuses = {
  O: "Open",
  P: "Partially fulfilled",
  F: "Fulfilled",
};
const Filters = Schema.Struct({
  from: Scalar.date.schema,
  to: Scalar.date.schema,
  status: Schema.Literals(["all", ...Struct.keys(statuses)]),
}).check(Schema.makeFilter(({ from, to }) => from <= to));
export function parseFilters(params: URLSearchParams) {
  return Schema.decodeUnknownOption(Filters)({
    from: params.get("from") ?? "1992-01-01",
    to: params.get("to") ?? "1998-12-31",
    status: params.get("status") ?? "all",
  });
}
export type Filters = typeof Filters.Type;
export type Row = Q.Row<typeof report>;

const priorities = [
  "1-URGENT",
  "2-HIGH",
  "3-MEDIUM",
  "4-NOT SPECIFIED",
  "5-LOW",
];
const fixtures = priorities.flatMap((priority, i) =>
  Array.from({ length: 9 + ((i * 7) % 11) }, (_, j) => ({
    o_orderpriority: priority,
    o_orderdate: `${1992 + (j % 7)}-0${1 + ((i + j) % 9)}-15`,
    o_orderstatus: j % 5 === 0 ? "P" : (j + i) % 3 === 0 ? "O" : "F",
  })),
);

export const localReport = Effect.gen(function* () {
  const { makeClient } = yield* Effect.promise(
    () => import("@effective-analytics/query/duckdb"),
  );
  const compute = Compute.make(yield* makeClient(), {
    database: "memory",
    target: {
      dialect: "duckdb",
      id: "local",
      access: "read-only",
      capabilities: duckdbCapabilities,
      domains: [],
    },
  });
  const { orders } = yield* compute.prepare({
    orders: Q.provide(
      report,
      Provider.bind(Orders, Q.values(Orders.fields, fixtures)),
    ),
  });
  return (input: Filters) => orders.all(input);
});

const prepareOrders = Effect.gen(function* () {
  const client = yield* DatabricksClient.DatabricksClient;
  const compute = Databricks.make(client, { catalogs: { sales: "samples" } });
  const { orders } = yield* compute.prepare({
    orders: Q.provide(
      report,
      Provider.table(Orders, "sales", ["tpch", "orders"]),
    ),
  });
  return (input: Filters) => orders.all(input);
});

export const liveReport = (mode: "databricks" | "databricks-user") =>
  Effect.gen(function* () {
    const lake = lakehouse({
      host: yield* Config.NonEmptyString("DATABRICKS_HOST"),
      warehouseId: yield* Config.NonEmptyString("DATABRICKS_WAREHOUSE_ID"),
    });
    if (mode === "databricks-user") {
      // Both catalog planning and execution belong to this request.
      return (input: Filters, headers: ProxyHeaders) =>
        prepareOrders.pipe(
          Effect.flatMap((run) => run(input)),
          Effect.provide(lake.asUser(headers)),
        );
    }
    const token = yield* Config.option(Config.Redacted("DATABRICKS_TOKEN"));
    const credentials =
      Option.isSome(token) && Redacted.value(token.value)
        ? { token: token.value }
        : {
            clientId: yield* Config.NonEmptyString("DATABRICKS_CLIENT_ID"),
            clientSecret: yield* Config.Redacted("DATABRICKS_CLIENT_SECRET"),
          };
    return yield* prepareOrders.pipe(Effect.provide(lake.asApp(credentials)));
  });
