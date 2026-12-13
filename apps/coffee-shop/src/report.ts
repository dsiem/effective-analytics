import { Effect, Redacted, Schema, Struct } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import {
  Compute,
  Provider,
  Q,
  Scalar,
  duckdbCapabilities,
} from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import {
  Credentials,
  DatabricksClient,
} from "@effective-analytics/databricks-sql";

const menu = {
  Latte: 450,
  Cappuccino: 400,
  Espresso: 250,
  "Cold brew": 425,
  Mocha: 500,
};
export const days = [
  "2026-12-07",
  "2026-12-08",
  "2026-12-09",
  "2026-12-10",
  "2026-12-11",
  "2026-12-12",
  "2026-12-13",
] as const;

const Sales = Q.relation("Sales", {
  day: Scalar.date,
  time: Scalar.text,
  product: Scalar.text,
  cents: Scalar.int4,
});

const report = Q.where(Q.from(Sales), (sale) =>
  Q.eq(sale.day, Q.param("day", Scalar.date)),
);
export type Row = Q.Row<typeof report>;

export const products = ["All", ...Struct.keys(menu)] as const;

const Filters = Schema.Struct({
  day: Schema.Literals(days),
  product: Schema.Literals(products),
});
export type Filters = typeof Filters.Type;
export function parseFilters(params: URLSearchParams) {
  return Schema.decodeUnknownOption(Filters)({
    day: params.get("day") ?? days[0],
    product: params.get("product") ?? "All",
  });
}

const orders = [
  "Latte",
  "Espresso",
  "Cappuccino",
  "Latte",
  "Cold brew",
  "Latte",
  "Mocha",
  "Cappuccino",
  "Latte",
  "Espresso",
  "Cold brew",
  "Cappuccino",
] as const;
const sales = days.flatMap((day, d) =>
  Array.from({ length: 23 + ((d * 5) % 13) }, (_, i) => {
    const product = orders[(i + d) % orders.length]!;
    const minutes = 420 + i * 17 + ((i * 9 + d) % 11);
    const time = new Date(minutes * 60000).toISOString().slice(11, 16);
    return { day, time, product, cents: menu[product] };
  }),
);
const dailySales = Q.provide(
  report,
  Provider.bind(Sales, Q.values(Sales.fields, sales)),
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
  const { read } = yield* compute.prepare({ read: dailySales });
  return (day: Filters["day"]) => read.all({ day });
});

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} for Databricks mode`);
  return value;
}

export const liveReport = Effect.gen(function* () {
  const workspace = required("DATABRICKS_HOST");
  const host = workspace.includes("://") ? workspace : `https://${workspace}`;
  const accessToken = process.env.DATABRICKS_TOKEN
    ? Effect.succeed(Redacted.make(process.env.DATABRICKS_TOKEN))
    : Credentials.clientCredentials({
        host,
        clientId: required("DATABRICKS_CLIENT_ID"),
        clientSecret: Redacted.make(required("DATABRICKS_CLIENT_SECRET")),
      });
  const client = yield* DatabricksClient.make({
    host,
    warehouseId: required("DATABRICKS_WAREHOUSE_ID"),
    accessToken,
  });
  const compute = Databricks.make(client, { catalogs: {} });
  const { read } = yield* compute.prepare({ read: dailySales });
  return (day: Filters["day"]) => read.all({ day });
}).pipe(Effect.provide(Reactivity.layer));
