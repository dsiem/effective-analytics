import {
  type Compute,
  Q,
  Scalar,
  Read,
  metricView,
} from "@effective-analytics/query";
import { metric } from "@effective-analytics/query/databricks";
import { report } from "@effective-analytics/query/http";
import { Effect, type Schema } from "effect";
import type { HttpServerResponse } from "effect/http";
import type { HttpApiClient } from "effect/http-api";
import type { SqlClient } from "effect/sql/SqlClient";
import { handler, respond } from "@effective-analytics/query/http/server";
import {
  api,
  item,
  items,
  leaders,
  sales,
  distances,
} from "./report-contracts.js";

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
void client.analytics.daily({ payload: { filters: { day: "2026-01-01" } } });
// @ts-expect-error a required filter makes the filters object mandatory
void client.analytics.daily({ payload: {} });
// @ts-expect-error supplying an optional filter still requires day
void client.analytics.daily({ payload: { filters: { regions: ["West"] } } });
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

sales.select({
  // @ts-expect-error an order count is not a dimension
  dimensions: ["orders"],
  measures: ["revenue"],
  filters: {},
});
// @ts-expect-error require at least one measure
sales.select({ dimensions: [], measures: [], filters: {} });
sales.select({
  dimensions: [],
  // @ts-expect-error a dimension cannot be used with MEASURE
  measures: ["day"],
  filters: {},
});
sales.select({
  dimensions: [],
  measures: ["orders"],
  // @ts-expect-error WHERE only filters dimensions
  filters: { min: { field: "revenue", op: "gte" } },
});

const from = ["main", "store", "sales"] as const;
metric(leaders, {
  from,
  // @ts-expect-error unknown column mapping
  columns: { gross: "Sales" },
});
// @ts-expect-error SQL input follows the endpoint schema
Read.sql(item, (sql, { name }) => sql`SELECT ${name}`);

const read = Read.sql(item, (sql, { id }) => sql`SELECT ${id}`);
const result = read.all({ id: 8 });
export const needsSql: Effect.Effect<
  readonly { label: string }[],
  unknown,
  SqlClient
> = result;
export const sqlRequired: [Effect.Services<typeof result>] extends [never]
  ? false
  : true = true;

declare const flag: boolean;
sales.select({
  // @ts-expect-error a conditional slot cannot promise both columns
  dimensions: [flag ? "region" : "day"],
  measures: ["orders"],
  filters: {},
});
sales.select({
  // @ts-expect-error a union of projections is not a fixed set of columns
  dimensions: flag ? ["region"] : ["day"],
  measures: ["orders"],
  filters: {},
});
sales.select({
  dimensions: [],
  // @ts-expect-error each measure must be fixed as well
  measures: [flag ? "orders" : "revenue"],
  filters: {},
});
declare const variadic: readonly ["region", ..."day"[]];
sales.select({
  // @ts-expect-error a variadic tail can be absent
  dimensions: variadic,
  measures: ["orders"],
  filters: {},
});
metric(distances, { from });
// @ts-expect-error pass the declaration, not a transformed HTTP endpoint
Read.sql(items.endpoint.prefix("/api"), (sql) => sql`SELECT label FROM items`);

const source = Q.from(Q.relation("Events", { id: Scalar.int8 }));
const readById = source.pipe(
  Q.where((row) => Q.eq(row.id, Q.param("id", Scalar.int8))),
);
const events = report("events", readById);
const after = source.pipe(
  Q.where((row) => Q.gt(row.id, Q.param("after", Scalar.int8))),
);
const before = source.pipe(
  Q.where((row) => Q.lt(row.id, Q.param("before", Scalar.int8))),
);
const chosen = flag ? after : before;
// @ts-expect-error a single endpoint cannot require parameters from an inactive branch
report("range", chosen);
// @ts-expect-error narrow the query before deriving its input schema
Q.inputSchema(chosen);
// A query with both predicates really does require both inputs.
const between = after.pipe(
  Q.where((row) => Q.lt(row.id, Q.param("before", Scalar.int8))),
);
const range = report("range", between);
export const bounds: typeof range.contract.input.Type = {
  after: 1n,
  before: 3n,
};
const optionalEnd = flag ? after : between;
// @ts-expect-error a shared parameter does not make the other bound optional
report("optionalEnd", optionalEnd);
// @ts-expect-error the unfiltered branch rejects every parameter
Q.inputSchema(flag ? source : after);
// Compute can still accept all the inputs that either branch might need.
export const bothBounds: Q.Input<typeof optionalEnd> = bounds;
// @ts-expect-error the end bound can still be required at execution
export const missingEnd: Q.Input<typeof optionalEnd> = { after: 1n };
report("sameInput", flag ? after : Q.orderBy(after, (row) => [Q.asc(row.id)]));
const eventRows = Effect.succeed([{ id: 1n }]);
export const scopedResponse = respond(events, eventRows);
// @ts-expect-error a request-scoped response must match the declared row type
export const invalidResponse = respond(events, Effect.succeed([{ id: "1" }]));
const preparedEvents = handler(events, ({ id }) => Effect.succeed([{ id }]));
export const decoded: Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  unknown,
  never
> = preparedEvents({ payload: { id: 1n } });
// @ts-expect-error a report with required filters cannot bind a parameterless read
handler(events, (_input?: {}) => eventRows);
// @ts-expect-error a zero-argument adapter cannot ignore required input
handler(events, () => eventRows);
// @ts-expect-error the provider requires an extra private input
handler(events, (_input: { id: bigint; tenant: string }) => eventRows);
// @ts-expect-error prepared reads return decoded rows, not driver strings
handler(events, (_input) => Effect.succeed([{ id: "1" }]));
// @ts-expect-error the id is a bigint
void preparedEvents({ payload: { id: 1 } });

declare const sessionRead: {
  readonly all: (input: {
    readonly id: bigint;
  }) => Effect.Effect<readonly { id: bigint }[], never, "Session">;
};
const scopedRead = handler(events, sessionRead.all)({ payload: { id: 1n } });
export const sessionRequired: Effect.Services<typeof scopedRead> = "Session";
// @ts-expect-error a prepared handler needs only its read's services
export const unrelated: Effect.Services<typeof scopedRead> = "Other";

declare const label: Schema.Codec<number, string, "ReadLabel", "WriteLabel">;
const labels = metricView({
  dimensions: { label: Scalar.make("text", label) },
  measures: { count: Scalar.int8 },
}).select({
  dimensions: ["label"],
  measures: ["count"],
  filters: { is: { field: "label", op: "eq" } },
});
const readLabels = metric(labels, { from }).all({ filters: { is: 3 } });
type LabelServices = Effect.Services<typeof readLabels>;
export const encoding: LabelServices = "WriteLabel";
export const decoding: LabelServices = "ReadLabel";
// @ts-expect-error metric services are limited to SQL and the selected codecs
export const unexpected: LabelServices = "Other";

export function parameterlessBindings(
  compute: Compute.Compute<"local", "duckdb">,
) {
  return Effect.gen(function* () {
    const data = Q.values(
      {
        region: Scalar.nullable(Scalar.text),
        revenue: Scalar.nullable(Scalar.double),
      },
      [
        { region: "A", revenue: 10 },
        { region: "B", revenue: 20 },
      ],
    );
    const { local } = yield* compute.prepare({ local: data });
    const ranking = report("ranking", leaders);
    // @ts-expect-error a parameterless prepared read would drop filters, order and limit
    handler(ranking, local);
    // @ts-expect-error optional inputs still require an adapter that receives them
    handler(ranking, () => local.all());
    // @ts-expect-error accepting only limit would silently drop filters and order
    handler(ranking, (_input: { limit?: number }) => local.all());
    handler(report("all", data), local);
  });
}

handler(events, (_input) => Effect.fail({ _tag: "Denied" } as const), {
  classifyError: (error) => {
    const tag: "Denied" = error._tag;
    // @ts-expect-error only the read's typed errors reach the classifier
    if (error.reason) return 502;
    return tag === "Denied" ? 403 : undefined;
  },
});
