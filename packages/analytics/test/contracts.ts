import { Schema, SchemaGetter } from "effect";
import {
  HttpApi,
  HttpApiGroup,
  HttpApiMiddleware,
  OpenApi,
} from "effect/http-api";
import { metricView, query } from "../src/index.js";

export const items = query("items", {
  payload: Schema.Struct({ id: Schema.Int }),
  row: Schema.Struct({ label: Schema.String }),
});

export const sales = metricView({
  dimensions: {
    region: Schema.NullOr(Schema.String),
    day: Schema.String,
    channel: Schema.FiniteFromString.check(Schema.isInt()),
  },
  measures: {
    revenue: Schema.NullOr(Schema.FiniteFromString),
    orders: Schema.BigIntFromString,
  },
});

export const leaders = sales.select("leaders", {
  dimensions: ["region"],
  measures: ["revenue"],
  filters: {
    from: { field: "day", op: "gte" },
    channel: { field: "channel", op: "eq" },
    after: { field: "region", op: "gt" },
    regions: { field: "region", op: "in" },
  },
});

export const total = sales.select("total", {
  dimensions: [],
  measures: ["orders"],
  filters: {},
});

const centimetres = Schema.FiniteFromString.pipe(
  Schema.decodeTo(Schema.Finite, {
    decode: SchemaGetter.transform((metres) => metres * 100),
    encode: SchemaGetter.transform((cm) => cm / 100),
  }),
);

export const distances = metricView({
  dimensions: { cm: Schema.NullOr(centimetres), id: Schema.BigIntFromString },
  measures: { count: Schema.BigIntFromString },
}).select("distances", {
  dimensions: ["cm"],
  measures: ["count"],
  filters: {
    exact: { field: "cm", op: "eq" },
    min: { field: "cm", op: "gte" },
    lengths: { field: "cm", op: "in" },
    id: { field: "id", op: "eq" },
  },
});

export class ReportMiddleware extends HttpApiMiddleware.Service<ReportMiddleware>()(
  "ReportMiddleware",
) {}

export const api = HttpApi.make("app").add(
  HttpApiGroup.make("analytics")
    .add(
      items.endpoint,
      leaders.endpoint,
      total.endpoint,
      distances.endpoint
        .middleware(ReportMiddleware)
        .prefix("/custom")
        .annotate(OpenApi.Description, "Distances"),
    )
    .prefix("/api"),
);
