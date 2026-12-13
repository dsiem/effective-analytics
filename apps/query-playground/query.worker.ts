import { Context, Effect, Layer, ManagedRuntime } from "effect";
import {
  Compute,
  Provider,
  Q,
  Scalar,
  postgresCapabilities,
  Spark,
  sparkCapabilities,
} from "@effective-analytics/query";
import {
  leaderboard,
  Orders,
  Users,
} from "../../packages/query/examples/leaderboard.js";
import { makePGliteDatabase } from "../../packages/query/support/pglite.js";

import type { PlaygroundRequest, PlaygroundResponse } from "./protocol.js";

const people = [
  { id: 2, name: "Mei", tenant: "west" },
  { id: 3, name: "Ana", tenant: "east" },
  { id: 8, name: "Ravi", tenant: "west" },
];
const directoryRows = people.map(({ id, name }) => ({ id, name }));
const inline = Q.values(Users.fields, directoryRows, [["id"]]);
const ordered = Q.orderBy(inline, (user) => [Q.asc(user.id)]);
const firstUsers = Q.take(ordered, Q.param("limit", Scalar.int4));
const directory = Q.from(Users).pipe(Q.orderBy((user) => [Q.asc(user.id)]));
const usersTable = Q.source("commerce", ["public", "users"], Users.fields, [
  ["id"],
]);
const userRecords = Q.values({ ...Users.fields, tenant: Scalar.text }, people, [
  ["id"],
]);
const orderRecords = Q.values({ ...Orders.fields, tenant: Scalar.text }, [
  { userId: 2, tenant: "west" },
  { userId: 2, tenant: "east" },
  { userId: 8, tenant: "west" },
  { userId: 8, tenant: "west" },
]);
const tenantId = Q.param("tenantId", Scalar.text);
const westUsers = Q.where(userRecords, (user) => Q.eq(user.tenant, tenantId));
const westOrders = Q.where(orderRecords, (order) =>
  Q.eq(order.tenant, tenantId),
);
const minOrders = Q.param("minOrders", Scalar.int8);
const countsByTenant = orderRecords.pipe(
  Q.groupCount((order) => ({ tenant: order.tenant }), "orders"),
  Q.where((row) => Q.gte(row.orders, minOrders)),
  Q.orderBy((row) => [Q.asc(row.tenant)]),
);

const inventory = Q.values({ product: Scalar.text, units: Scalar.int4 }, [
  { product: "Bolts", units: 7 },
  { product: "Nuts", units: 12 },
  { product: "Washers", units: 25 },
]);
const lowStock = inventory.pipe(
  Q.where((row) => Q.lt(row.units, Q.param("threshold", Scalar.int4))),
  Q.orderBy((row) => [Q.asc(row.units)]),
  (sorted) => Q.take(sorted, Q.literal(Scalar.int4, 2)),
);
const counts = orderRecords.pipe(
  Q.groupCount((order) => ({ userId: order.userId }), "orders"),
);

const sales = Q.values(
  { shop: Scalar.text, channel: Scalar.text, amount: Scalar.double },
  [
    { shop: "Pier", channel: "Web", amount: 24 },
    { shop: "Pier", channel: "Counter", amount: 18 },
    { shop: "Park", channel: "Counter", amount: 12 },
    { shop: "Park", channel: "Counter", amount: 8 },
  ],
);
const byShop = sales.pipe(
  Q.where((sale) => Q.eq(sale.shop, Q.param("shop", Scalar.text))),
  Q.aggregate(
    () => ({}),
    ({ rows }) => ({
      orders: rows.count(),
      revenue: Q.coalesce(
        rows.sum((sale) => sale.amount),
        0,
      ),
    }),
  ),
);
const shifts = Q.values(
  {
    name: Scalar.text,
    start: Scalar.timestamp,
    end: Scalar.nullable(Scalar.timestamp),
  },
  [
    { name: "Mei", start: "2026-03-01 23:50:00", end: "2026-03-02 00:02:30" },
    { name: "Ana", start: "2026-03-02 08:00:00", end: null },
  ],
);
const spark = Spark.make(
  () => Effect.die("The playground only generates Spark SQL."),
  {
    dialect: "spark",
    id: "preview",
    access: "read-only",
    capabilities: sparkCapabilities,
    domains: [],
  },
);

const boxSize = Q.param("boxSize", Scalar.int4);
const packed = Q.select(inventory, (row) => ({
  product: row.product,
  units: row.units,
  fullBoxes: Q.divide(row.units, boxSize),
  looseUnits: Q.mod(row.units, boxSize),
}));
const packingByProduct = packed.pipe(Q.orderBy((row) => [Q.asc(row.product)]));

const customersIn = (tenant: string) => {
  const orders = Q.where(orderRecords, (order) => Q.eq(order.tenant, tenant));
  return Q.select(orders, (order) => ({ userId: order.userId }));
};
const westCustomers = customersIn("west");
const eastCustomers = customersIn("east");

class BrowserCompute extends Context.Service<
  BrowserCompute,
  Compute.Compute<"playground">
>()("playground/BrowserCompute") {}

const runtime = ManagedRuntime.make(
  Layer.effect(
    BrowserCompute,
    Effect.gen(function* () {
      const { sql } = yield* makePGliteDatabase();
      yield* sql.unsafe(
        "CREATE TABLE public.users (id int4 PRIMARY KEY, name text NOT NULL)",
      );
      for (const { id, name } of directoryRows) {
        yield* sql.unsafe("INSERT INTO public.users VALUES ($1, $2)", [
          id,
          name,
        ]);
      }
      return Compute.make(sql, {
        database: "postgres",
        target: {
          id: "playground",
          access: "read-only",
          dialect: "postgres",
          capabilities: postgresCapabilities,
          domains: [{ domain: "commerce", database: "postgres" }],
        },
      });
    }),
  ),
);

const planFirstUsers = Effect.runSync(
  Effect.cached(BrowserCompute.use((compute) => compute.plan(firstUsers))),
);

const prepared = Effect.runSync(
  Effect.cached(
    BrowserCompute.use((compute) => compute.prepare({ lowStock, byShop })),
  ),
);

function readLesson(request: PlaygroundRequest) {
  return Effect.gen(function* () {
    const compute = yield* BrowserCompute;
    switch (request.lesson) {
      case "read": {
        const plan = yield* compute.plan(firstUsers);
        return {
          plan,
          rows: yield* compute.execute(plan, { limit: request.limit }),
        };
      }
      case "stock": {
        const plan = yield* compute.plan(lowStock);
        return {
          plan,
          rows: yield* compute.execute(plan, { threshold: request.threshold }),
        };
      }
      case "sql": {
        const query = inventory.pipe(
          Q.orderBy((row) => [
            request.by === "units" ? Q.desc(row.units) : Q.asc(row.product),
          ]),
        );
        const plan = yield* compute.plan(query);
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "join": {
        const join = request.includeAll ? Q.leftJoin : Q.innerJoin;
        const query = join(
          inline,
          counts,
          (user, count) => Q.eq(user.id, count.userId),
          (user, count) => ({ name: user.name, orders: count.orders }),
        ).pipe(Q.orderBy((row) => [Q.asc(row.name)]));
        const plan = yield* compute.plan(query);
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "time": {
        const query = shifts.pipe(
          Q.select((row) => {
            const seconds = Q.timestampDiffSeconds(row.start, row.end);
            return {
              name: row.name,
              day: Q.dateOf(row.start),
              hour: Q.hour(row.start),
              duration: request.minutes ? Q.divide(seconds, 60) : seconds,
            };
          }),
          Q.orderBy((row) => [Q.asc(row.day)]),
        );
        const plan = yield* compute.plan(query);
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "missing": {
        const query = shifts.pipe(
          Q.select((row) => ({
            name: row.name,
            end: request.fallback
              ? Q.coalesce(row.end, "2026-03-02 09:00:00")
              : row.end,
          })),
          Q.orderBy((row) => [Q.asc(row.name)]),
        );
        const plan = yield* compute.plan(query);
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "breakdowns": {
        if (request.separate) {
          const query = sales.pipe(
            Q.breakdowns(
              ({ shop, channel }) => ({ shop, channel }),
              (rows) => ({ orders: rows.count() }),
            ),
            Q.orderBy((row) => [
              Q.asc(row.dimension),
              Q.asc(row.shop),
              Q.asc(row.channel),
            ]),
          );
          const plan = yield* compute.plan(query);
          return { plan, rows: yield* compute.execute(plan, {}) };
        }
        const query = sales.pipe(
          Q.groupCount(({ shop, channel }) => ({ shop, channel }), "orders"),
          Q.orderBy((row) => [Q.asc(row.shop), Q.asc(row.channel)]),
        );
        const plan = yield* compute.plan(query);
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "prepare": {
        const { lowStock } = yield* prepared;
        return {
          plan: lowStock.plan,
          rows: yield* lowStock.all({ threshold: request.threshold }),
        };
      }
      case "report": {
        const { byShop } = yield* prepared;
        return {
          plan: byShop.plan,
          rows: [yield* byShop.exactlyOne({ shop: request.shop })],
        };
      }
      case "dialects": {
        if (request.dialect === "spark")
          return { plan: yield* spark.plan(lowStock), rows: null };
        const plan = yield* compute.plan(lowStock);
        return { plan, rows: yield* compute.execute(plan, { threshold: 15 }) };
      }
      case "plan": {
        const plan = yield* planFirstUsers;
        const rows =
          request.limit === null
            ? null
            : yield* compute.execute(plan, { limit: request.limit });
        return { plan, rows };
      }
      case "source": {
        const source =
          request.source === "inline" ? inline : Q.table(usersTable);
        const plan = yield* compute.plan(
          directory.pipe(Q.provide(Provider.bind(Users, source))),
        );
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "tenant": {
        const query = Q.provide(
          leaderboard,
          Provider.merge(
            Provider.bind(Users, westUsers),
            Provider.bind(Orders, request.filtered ? westOrders : orderRecords),
          ),
        );
        const plan = yield* compute.plan(query);
        return {
          plan,
          rows: yield* compute.execute(plan, { tenantId: "west", limit: 2 }),
        };
      }
      case "aggregate": {
        const plan = yield* compute.plan(countsByTenant);
        return {
          plan,
          rows: yield* compute.execute(plan, { minOrders: request.minOrders }),
        };
      }
      case "filters": {
        const matching = Q.where(userRecords, (user) => {
          const inWest = Q.eq(user.tenant, "west");
          const startsWithM = Q.like(user.name, "M%");
          switch (request.match) {
            case "both":
              return Q.and(inWest, startsWithM);
            case "either":
              return Q.or(inWest, startsWithM);
            case "neither":
              return Q.not(Q.or(inWest, startsWithM));
          }
        });
        const plan = yield* compute.plan(
          matching.pipe(Q.orderBy((user) => [Q.asc(user.id)])),
        );
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
      case "arithmetic": {
        const plan = yield* compute.plan(packingByProduct);
        return {
          plan,
          rows: yield* compute.execute(plan, { boxSize: request.boxSize }),
        };
      }
      case "sets": {
        const customers = Q[request.operator](westCustomers, eastCustomers);
        const plan = yield* compute.plan(
          customers.pipe(Q.orderBy((row) => [Q.asc(row.userId)])),
        );
        return { plan, rows: yield* compute.execute(plan, {}) };
      }
    }
  });
}

// PGlite can reject a WASM download before its initialization promise settles.
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  self.reportError(event.reason);
});

self.onmessage = async ({ data }: MessageEvent<PlaygroundRequest>) => {
  try {
    const { plan, rows } = await runtime.runPromise(readLesson(data));
    const { parameters, bindings, sources } = plan.explanation;
    self.postMessage({
      id: data.id,
      rows,
      sql: plan.sql,
      parameters: parameters.map((item) => item.name),
      bindings: bindings.map((item) => item.relation),
      sources: sources.map((item) => item.table.join(".")),
    } satisfies PlaygroundResponse);
  } catch (error) {
    self.postMessage({
      id: data.id,
      error: String(error),
    } satisfies PlaygroundResponse);
  }
};
