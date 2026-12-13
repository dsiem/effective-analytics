# Typed reports for Effect HTTP

Define a report once and call it through Effect's generated HTTP client.
[Query](../query/) describes the computation. Analytics exposes its public
inputs and rows. Keep physical sources, credentials and authorization on
the server.

| Report source             | Shared declaration                    | Server handler                     |
| ------------------------- | ------------------------------------- | ---------------------------------- |
| Query read                | `report("leaders", leaderboard)`      | `prepared(leaders, reads.leaders)` |
| Unity Catalog metric view | `sales.select("revenue", projection)` | `metric(revenue, { from })`        |
| Custom SQL                | `report("items", { payload, row })`   | `statement(items, execute)`        |

Install `@effective-analytics/analytics` and its peers
`@effective-analytics/query` and `effect@4.2.1`. In this workspace use
`workspace:*` for both packages. To try the packages in a separate app,
build and pack them from the repository root, then install both archives
with Effect.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/query pack --out "$PWD/query.tgz"
pnpm --filter @effective-analytics/analytics pack --out "$PWD/analytics.tgz"
```

## Share the contract

In `contracts.ts`, declare a logical read for stores with at least a given
number of orders. The same API can expose a metric view and a SQL lookup.

```ts
import { Schema } from "effect";
import { HttpApi, HttpApiGroup } from "effect/http-api";
import { Q, Scalar } from "@effective-analytics/query";
import { metricView, report } from "@effective-analytics/analytics";

export const Stores = Q.relation("Stores", {
  region: Scalar.text,
  orders: Scalar.int8,
});
export const leaderboard = Q.from(Stores).pipe(
  Q.where((row) => Q.gte(row.orders, Q.param("minimum", Scalar.int8))),
  Q.orderBy((row) => [Q.desc(row.orders)]),
);
export const leaders = report("leaders", leaderboard);

const sales = metricView({
  dimensions: { region: Scalar.text, day: Scalar.date },
  measures: { revenue: Scalar.double, orders: Scalar.int8 },
});
export const revenue = sales.select("revenue", {
  dimensions: ["region"],
  measures: ["revenue"],
  filters: { from: { field: "day", op: "gte" } },
});

export const items = report("items", {
  payload: Schema.Struct({ id: Schema.Int }),
  row: Schema.Struct({ label: Schema.String }),
});

export const api = HttpApi.make("app").add(
  HttpApiGroup.make("analytics")
    .add(leaders.endpoint, revenue.endpoint, items.endpoint)
    .prefix("/api"),
);
```

Apply middleware, prefixes and annotations to `.endpoint`. Pass the
declaration itself to the server handler. Only declare public inputs in
the shared read. `report` derives the payload with `Q.inputSchema` and the
row from the selected scalars. It rejects reads with providers attached
because a provider can introduce private parameters.

## Call the reports

In `client.ts`, the generated `leaders` method takes a bigint minimum and
returns rows with a string region and bigint order count. The metric report
can filter on day without including it in its rows.

```ts
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { api } from "./contracts.js";

export const dashboard = Effect.gen(function* () {
  const { analytics } = yield* HttpApiClient.make(api);
  const stores = yield* analytics.leaders({ payload: { minimum: 10n } });
  const regions = yield* analytics.revenue({
    payload: {
      filters: { from: "2026-01-01" },
      orderBy: { field: "revenue", direction: "desc" },
      limit: 10,
    },
  });
  return { stores, regions };
}).pipe(Effect.provide(FetchHttpClient.layer));
```

Browsers use the current origin. In Node pass
`{ baseUrl: "http://localhost:3000" }` as the second argument to
`HttpApiClient.make`. Effect UI applications can use the same group and
endpoint names with `UiHttpApi.QueryService`.

## Bind the server

In `server.ts`, supply a physical source and prepare the logical read once
in the compute's scope. Here the provider supplies sample data. Replace it
with a table or a policy-filtered Query read in production.

```ts
import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { Compute, Provider, Q } from "@effective-analytics/query";
import {
  metric,
  prepared,
  statement,
} from "@effective-analytics/analytics/server";
import {
  api,
  items,
  leaderboard,
  leaders,
  revenue,
  Stores,
} from "./contracts.js";

export const routes = (compute: Compute.Compute<"reports", "duckdb">) =>
  Effect.gen(function* () {
    const source = Q.values(Stores.fields, [{ region: "West", orders: 25n }]);
    const reads = yield* compute.prepare({
      leaders: Q.provide(leaderboard, Provider.bind(Stores, source)),
    });
    const handlers = HttpApiBuilder.group(api, "analytics", (group) =>
      group.handleAll({
        leaders: prepared(leaders, reads.leaders),
        revenue: metric(revenue, {
          from: ["main", "store", "sales"],
          columns: { revenue: "Net Revenue", day: "Event Date" },
        }),
        items: statement(
          items,
          (sql, { id }) => sql`SELECT label FROM items WHERE id = ${id}`,
        ),
      }),
    );
    return HttpApiBuilder.layer(api).pipe(Layer.provide(handlers));
  });
```

Mount the resulting layer with `HttpRouter.serve` or `HttpRouter.toWebHandler`.
The [complete DuckDB example](test/prepared.test.ts) runs a prepared Query
through the HTTP server and generated client. It also shows how to supply a
private tenant parameter with an `all` adapter. Resolve the tenant from the
authenticated viewer in a real app. A prepared read keeps its owning compute
and its Effect service requirements. Scope it to the authorized identity.

`metric` and `statement` resolve `SqlClient` per request. Supply the
[Databricks SQL adapter](../databricks-sql/) for metric views.
`statement` decodes driver rows with the declared nonempty `Schema.Struct`
and drops undeclared columns. For a report without parameters, send
`{ payload: {} }`. Use `Schema.Record(Schema.String, Schema.Never)` for a
custom empty payload. Effect's empty struct passes arbitrary values through.

## Metric views

- Select a fixed set of dimensions and at least one measure. Use
  `dimensions: []` for a grand total. Databricks evaluates
  [MEASURE](https://docs.databricks.com/aws/en/uc-semantics/metric-views/query)
  over the selected dimensions. Only selected columns can be ranked.
- Use Query scalars for both dimensions and measures. For a nullable
  amount use `Scalar.nullable(Scalar.double)`. Use `Scalar.int8` for exact
  counts and `Scalar.numeric` for decimal strings. A custom `Scalar.make`
  codec decodes rows and encodes filter values back to storage units.
  The [centimetres example](test/contracts.ts) shares one codec between
  Query and a metric view.
- Omit `filters` to disable filtering. Declared filters are optional and
  combine with AND. Use `eq`, `gt`, `gte`, `lt`, `lte` or `in`. Lists accept
  1 to 100 values. Nullable dimensions accept null for equality and list
  membership. Enforce access permissions independently of client filters.
- The limit defaults to 100 and accepts integers from 1 to 1,000.
  Dimensions break ranking ties. Each physical name must be a single
  identifier. The server snapshots the selection and bindings, binds
  values and casts parameters to their Spark SQL types.

Invalid payloads and parameter encoding failures return HTTP 400. SQL
authorization errors return `Forbidden` (403). Other execution and row
decoding failures return `QueryFailed` (502). Errors omit warehouse messages
and row data.

## Verify against a live SQL warehouse

The opt-in [live test](test/live.ts) starts an HTTP server on loopback,
creates a uniquely named Unity Catalog metric view over seven synthetic
rows and queries it through the generated client. A prepared Query read
uses the same custom scalars on the same warehouse. The test prints
requests, parameterized SQL, statement IDs, HTTP JSON and decoded rows.

Use a development schema where you can create views. This test runs
billable SQL and can wake a stopped warehouse. Set `DATABRICKS_HOST`,
`DATABRICKS_WAREHOUSE_ID`, `DATABRICKS_CATALOG`, `DATABRICKS_SCHEMA` and
`DATABRICKS_TOKEN` in the environment. From the repository root, run

```sh
pnpm --filter @effective-analytics/analytics... run build
pnpm --filter @effective-analytics/analytics run smoke:live
```

The first request establishes an unfiltered ranking. The next requests
filter to East and West at or above 125 cm, reverse the ranking to test
ties, and reuse the winning row as an exact filter. The warehouse sees
`E`, `W` and 1.25 metres. The client sees the original names and centimetres
and receives the exact bigint `9007199254740993n`.

The test drops its own view when its Effect scope closes, including on
assertion failure. If the process is killed or the warehouse connection
is lost, check the exact `ea_live_…` name printed at startup before cleanup.
