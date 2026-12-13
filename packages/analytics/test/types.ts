import { type Effect, identity } from "effect";
import type { HttpApiClient } from "effect/http-api";
import type { SqlClient } from "effect/sql/SqlClient";
import { metric, statement } from "../src/server.js";
import { api, items, leaders, sales, distances } from "./contracts.js";

declare const client: HttpApiClient.ForApi<typeof api>;
const request = client.analytics.leaders({
  payload: {
    filters: { from: "2025-01-01", channel: 12, regions: ["West", null] },
  },
});
declare const row: Effect.Success<typeof request>[number];
export const revenue: number | null = row.revenue;
// @ts-expect-error a nullable measure must be narrowed
export const nonNull: number = row.revenue;
// @ts-expect-error unselected measures are absent
export const orders = row.orders;
// @ts-expect-error filter dimensions are not projected
export const day = row.day;
// @ts-expect-error a report with no filters accepts none
void client.analytics.total({ payload: { filters: { channel: 2 } } });
// @ts-expect-error range bounds cannot be null even for nullable dimensions
void client.analytics.leaders({ payload: { filters: { after: null } } });
// @ts-expect-error channel is a numeric dimension
void client.analytics.leaders({ payload: { filters: { channel: "12" } } });
// @ts-expect-error empty lists are not IN filters
void client.analytics.leaders({ payload: { filters: { regions: [] } } });
void client.analytics.leaders({
  // @ts-expect-error only selected columns support ranking
  payload: { orderBy: { field: "day", direction: "desc" } },
});
// @ts-expect-error the named method requires an id
void client.analytics.items({ payload: {} });
// @ts-expect-error unknown endpoint
void client.analytics.regions();

sales.select("oops", {
  // @ts-expect-error an order count is not a dimension
  dimensions: ["orders"],
  measures: ["revenue"],
  filters: {},
});
// @ts-expect-error require at least one measure
sales.select("oops", { dimensions: [], measures: [], filters: {} });
sales.select("oops", {
  dimensions: [],
  // @ts-expect-error a dimension cannot be used with MEASURE
  measures: ["day"],
  filters: {},
});
sales.select("oops", {
  dimensions: [],
  measures: ["orders"],
  // @ts-expect-error WHERE only filters dimensions
  filters: { min: { field: "revenue", op: "gte" } },
});

const from = ["main", "store", "sales"] as const;
metric(leaders, {
  from,
  parameters: { region: identity, day: identity, channel: identity },
  // @ts-expect-error unknown column mapping
  columns: { gross: "Sales" },
});
// @ts-expect-error SQL input follows the endpoint schema
statement(items, (sql, { name }) => sql`SELECT ${name}`);

const read = statement(items, (sql, { id }) => sql`SELECT ${id}`);
const result = read({ payload: { id: 8 } });
export const needsSql: Effect.Effect<
  readonly { label: string }[],
  unknown,
  SqlClient
> = result;
export const sqlRequired: [Effect.Services<typeof result>] extends [never]
  ? false
  : true = true;

declare const flag: boolean;
sales.select("dynamic", {
  // @ts-expect-error a conditional slot cannot promise both columns
  dimensions: [flag ? "region" : "day"],
  measures: ["orders"],
  filters: {},
});
sales.select("dynamic", {
  // @ts-expect-error a union of projections is not a fixed set of columns
  dimensions: flag ? ["region"] : ["day"],
  measures: ["orders"],
  filters: {},
});
sales.select("dynamic", {
  dimensions: [],
  // @ts-expect-error each measure must be fixed as well
  measures: [flag ? "orders" : "revenue"],
  filters: {},
});
declare const variadic: readonly ["region", ..."day"[]];
sales.select("dynamic", {
  // @ts-expect-error a variadic tail can be absent
  dimensions: variadic,
  measures: ["orders"],
  filters: {},
});
// @ts-expect-error filtered dimensions require explicit SQL conversions
metric(distances, { from });
metric(distances, {
  from,
  // @ts-expect-error a length is decoded as a number
  parameters: { cm: (value: string) => value, id: identity },
});
// @ts-expect-error pass the declaration, not a transformed HTTP endpoint
statement(items.endpoint.prefix("/api"), (sql) => sql`SELECT label FROM items`);
