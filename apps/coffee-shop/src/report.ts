import {
  Config,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Struct,
} from "effect";
import { isSqlError } from "effect/sql/SqlError";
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

const prepareSales = Effect.gen(function* () {
  const client = yield* DatabricksClient.DatabricksClient;
  const compute = Databricks.make(client, { catalogs: {} });
  const { read } = yield* compute.prepare({ read: dailySales });
  return (day: Filters["day"]) => read.all({ day });
});

type LiveMode = "databricks" | "databricks-user";

export const isViewerDenial = (
  mode: LiveMode | "demo",
  error: { readonly _tag: string },
) =>
  mode === "databricks-user" &&
  (error._tag === "PermissionDenied" ||
    (isSqlError(error) &&
      (error.reason._tag === "AuthorizationError" ||
        error.reason._tag === "AuthenticationError")));

export const liveReport = (mode: LiveMode) =>
  Effect.gen(function* () {
    const lake = lakehouse({
      host: yield* Config.NonEmptyString("DATABRICKS_HOST"),
      warehouseId: yield* Config.NonEmptyString("DATABRICKS_WAREHOUSE_ID"),
    });
    if (mode === "databricks-user") {
      // Both planning and execution belong to this request.
      return (input: Filters["day"], headers: ProxyHeaders) =>
        prepareSales.pipe(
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
    const app = yield* Layer.build(lake.asApp(credentials));
    const run = yield* prepareSales.pipe(Effect.provide(app));
    return (day: Filters["day"]) => run(day).pipe(Effect.provide(app));
  });
