# Typed analytics endpoints for Effect

Which regions had the highest revenue after January 1? Declare the columns
once, then let the client choose a date, a ranking and a row limit. The
server owns the SQL, the physical view name and the mapping to Unity Catalog.

Add `@effective-analytics/analytics` as a `workspace:*` dependency in this
repository. For a separate app, run these commands from the repository root
and install the archive alongside `effect@4.2.1`.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/analytics pack --out "$PWD/analytics.tgz"
```

## Share the contract

In `contracts.ts`, declare a lookup and a ranked report. Each declaration
provides an Effect HTTP endpoint through `.endpoint`. Add middleware,
prefixes or annotations to that endpoint. Pass the declaration itself to
the server binding. The group prefix puts both POST routes under `/api`.

```ts
import { Schema } from "effect";
import { HttpApi, HttpApiGroup } from "effect/http-api";
import { metricView, query } from "@effective-analytics/analytics";

export const items = query("items", {
  payload: Schema.Struct({ id: Schema.Int }),
  row: Schema.Struct({ label: Schema.String }),
});

const sales = metricView({
  dimensions: { region: Schema.String, day: Schema.String },
  measures: {
    revenue: Schema.FiniteFromString,
    orders: Schema.BigIntFromString,
  },
});

export const leaders = sales.select("leaders", {
  dimensions: ["region"],
  measures: ["revenue"],
  filters: {
    from: { field: "day", op: "gte" },
    regions: { field: "region", op: "in" },
  },
});

export const api = HttpApi.make("app").add(
  HttpApiGroup.make("analytics")
    .add(items.endpoint, leaders.endpoint)
    .prefix("/api"),
);
```

## Call the report

Effect builds a client from the same API. The inferred row has a string
`region` and a numeric `revenue`. Only the selected columns are available
for ranking or reading. A date can filter the report without appearing
in its rows.

```ts
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { api } from "./contracts.js";

export const topRegions = Effect.gen(function* () {
  const { analytics } = yield* HttpApiClient.make(api);
  return yield* analytics.leaders({
    payload: {
      filters: { from: "2026-01-01" },
      orderBy: { field: "revenue", direction: "desc" },
      limit: 10,
    },
  });
}).pipe(Effect.provide(FetchHttpClient.layer));
```

In a browser this uses the current origin. In Node pass
`{ baseUrl: "http://localhost:3000" }` as the second argument to
`HttpApiClient.make`. An existing Effect UI application can use the group
and endpoint names with `UiHttpApi.QueryService`.

## Bind the server

Provide the [Databricks SQL adapter](../databricks-sql/) as `SqlClient`.
The handlers resolve it when the request runs, so middleware can supply
a viewer-specific client. Keep credentials and these bindings on the server.

```ts
import { identity, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { metric, statement } from "@effective-analytics/analytics/server";
import { api, items, leaders } from "./contracts.js";

const handlers = HttpApiBuilder.group(api, "analytics", (group) =>
  group.handleAll({
    items: statement(
      items,
      (sql, { id }) => sql`SELECT label FROM items WHERE id = ${id}`,
    ),
    leaders: metric(leaders, {
      from: ["main", "store", "sales"],
      columns: { revenue: "Net Revenue", day: "Event Date" },
      parameters: { day: identity, region: identity },
    }),
  }),
);

export const routes = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers));
```

Mount `routes` with `HttpRouter.serve` or `HttpRouter.toWebHandler`. See the
[HTTP test](test/analytics.test.ts) for a complete application with two SQL
contexts. To serve an existing typed Effect, use a regular handler in
`handleAll`, for example `items: ({ payload }) => lookup(payload.id)`. The
handler must return the declared rows and map its failures to the endpoint's
public errors.

Use a nonempty `Schema.Struct` for `row`. The handler drops undeclared
columns. An empty Effect struct would pass the entire driver row through,
so `query` rejects it at declaration time.

### How metric views work

- Each selection fixes the projected columns and declares at least one
  measure. To switch between grouping by day and grouping by region,
  declare two reports and choose between their client methods. Report
  declarations and bindings copy their inputs. Use `dimensions: []` for a
  grand total. Databricks evaluates [MEASURE](https://docs.databricks.com/aws/en/uc-semantics/metric-views/query)
  over the selected dimensions. Names default to their logical keys. Use
  `columns` for physical names such as `Net Revenue`. Each identifier must
  be a single part.
- All filters are optional and combine with AND. Use `eq`, `gt`, `gte`,
  `lt`, `lte` or `in`. Lists accept 1 to 100 values. Nullable dimensions
  accept null for equality or list membership. Use `filters: {}` in a
  selection to disable filtering. Enforce access permissions independently
  of these client choices.
- The limit defaults to 100 and accepts integers from 1 to 1,000. The
  selected dimensions break ranking ties. The server binds filter values
  and casts the bound limit to Spark INT.
- Databricks inline rows contain strings and SQL nulls. Use
  `Schema.NullOr(Schema.FiniteFromString)` for a nullable number or
  `Schema.BigIntFromString` for exact counts. The client receives the
  decoded values. Filter inputs use the dimension's decoded type.
- In `metric`, supply one `parameters` function per filtered dimension.
  Use Effect's `identity` when the decoded value is already in storage
  units. For a dimension displayed in centimetres and stored in metres,
  use `parameters: { cm: (cm) => cm / 100 }`. Each function receives a
  non-null value, including each non-null member of an `in` list. Keep
  conversions pure and total. Omit `parameters` for unfiltered reports.
- Converted parameters must be strings, booleans, valid dates, finite
  numbers with safe integers, or signed 64-bit bigints. Invalid parameters
  and payloads return HTTP 400 before SQL submission. SQL authorization errors return
  `Forbidden` (403). Other SQL or row decoding failures return `QueryFailed`
  (502). The responses omit warehouse messages and row data.
