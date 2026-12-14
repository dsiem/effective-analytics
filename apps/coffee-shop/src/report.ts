import {
  Cache,
  Config,
  Effect,
  Exit,
  Layer,
  Option,
  Record,
  Redacted,
  Schema,
  Struct,
} from "effect";
import { isSqlError } from "effect/sql/SqlError";
import { warehouseSession } from "@effective-analytics/databricks-sql/warehouse";
import type { ProxyHeaders } from "@effective-analytics/databricks-workspace";
import {
  Compute,
  Provider,
  Q,
  Scalar,
  duckdbCapabilities,
} from "@effective-analytics/query";
import * as Databricks from "@effective-analytics/query/databricks";
import { DatabricksClient } from "@effective-analytics/databricks-sql";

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

const saleDay = Scalar.make("date", Schema.Literals(days), "date");
export const report = Q.where(Q.from(Sales), (sale) =>
  Q.eq(sale.day, Q.param("day", saleDay)),
);
export type Row = Q.Row<typeof report>;

export const products = ["All", ...Struct.keys(menu)] as const;

const decodeInput = Schema.decodeUnknownOption(Q.inputSchema(report));
const decodeProduct = Schema.decodeUnknownOption(Schema.Literals(products));
export type Filters = Q.Input<typeof report> & {
  readonly product: (typeof products)[number];
};
export function parseFilters(params: URLSearchParams) {
  return Option.gen(function* () {
    const { day } = yield* decodeInput({
      day: params.get("day") ?? days[0],
    });
    const product = yield* decodeProduct(params.get("product") ?? "All");
    return { day, product };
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
const withSales = (rows: readonly Row[]) =>
  Q.provide(report, Provider.bind(Sales, Q.values(Sales.fields, rows)));

// VALUES is sent with the statement. Bind only the requested day's fixture.
const dailySales = Record.fromIterableWith(days, (day) => [
  day,
  withSales(sales.filter((sale) => sale.day === day)),
]);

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
  const { read } = yield* compute.prepare({ read: withSales(sales) });
  return read;
});

type Day = Filters["day"];
const loadDay = Effect.fn("CoffeeShop.loadDay")(function* (day: Day) {
  const query = dailySales[day];
  if (!query)
    return yield* new Compute.ExecutionError({
      reason: "Input",
      parameter: "day",
      message: "Unknown day",
    });
  const client = yield* DatabricksClient.DatabricksClient;
  const compute = Databricks.make(client, { catalogs: {} });
  return yield* compute.run(query, { day });
});

type LiveMode = "databricks" | "databricks-user";

export const isViewerDenial = (
  mode: LiveMode | "demo",
  error: { readonly _tag: string },
) =>
  mode === "databricks-user" &&
  (error._tag === "PermissionDenied" ||
    (isSqlError(error) &&
      (DatabricksClient.isStatementDenied(error) ||
        (error.reason._tag === "AuthenticationError" &&
          error.reason.operation !== "authenticate" &&
          error.reason.operation !== "download"))));

export const liveReport = (mode: LiveMode) =>
  Effect.gen(function* () {
    const session = warehouseSession({
      host: yield* Config.NonEmptyString("DATABRICKS_HOST"),
      warehouseId: yield* Config.NonEmptyString("DATABRICKS_WAREHOUSE_ID"),
    });
    if (mode === "databricks-user") {
      // Both planning and execution belong to this request.
      return (headers: ProxyHeaders) => ({
        all: ({ day }: Q.Input<typeof report>) =>
          loadDay(day).pipe(Effect.provide(session.asUser(headers))),
      });
    }
    const token = yield* Config.option(Config.Redacted("DATABRICKS_TOKEN"));
    const credentials =
      Option.isSome(token) && Redacted.value(token.value)
        ? { token: token.value }
        : {
            clientId: yield* Config.NonEmptyString("DATABRICKS_CLIENT_ID"),
            clientSecret: yield* Config.Redacted("DATABRICKS_CLIENT_SECRET"),
          };
    const app = yield* Layer.build(session.asApp(credentials));
    const cache = yield* Cache.makeWith(
      (day: Day) => loadDay(day).pipe(Effect.provide(app)),
      {
        capacity: days.length,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? "60 seconds" : 0),
      },
    );
    return () => ({
      all: ({ day }: Q.Input<typeof report>) => Cache.get(cache, day),
    });
  });
