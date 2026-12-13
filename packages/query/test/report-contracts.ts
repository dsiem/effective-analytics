import { Scalar, metricView } from "@effective-analytics/query";
import { Schema, SchemaGetter } from "effect";
import {
  HttpApi,
  HttpApiGroup,
  HttpApiMiddleware,
  OpenApi,
} from "effect/http-api";
import { report } from "@effective-analytics/query/http";

export const item = {
  input: Schema.Struct({ id: Schema.Int }),
  row: Schema.Struct({ label: Schema.String }),
};
export const items = report("items", item);

export const sales = metricView({
  dimensions: {
    region: Scalar.nullable(Scalar.text),
    day: Scalar.date,
    channel: Scalar.int4,
  },
  measures: {
    revenue: Scalar.nullable(Scalar.double),
    orders: Scalar.int8,
  },
});

export const leaders = sales.select({
  dimensions: ["region"],
  measures: ["revenue"],
  filters: {
    from: { field: "day", op: "gte" },
    channel: { field: "channel", op: "eq" },
    after: { field: "region", op: "gt" },
    regions: { field: "region", op: "in" },
  },
});

export const daily = sales.select({
  dimensions: ["region"],
  measures: ["orders", "revenue"],
  filters: {
    day: { field: "day", op: "eq", required: true },
    regions: { field: "region", op: "in" },
  },
  maxRows: 20,
});

export const total = sales.select({
  dimensions: [],
  measures: ["orders"],
});

export const centimetres = Scalar.make(
  "double",
  Schema.Finite.pipe(
    Schema.decodeTo(Schema.Finite, {
      decode: SchemaGetter.transform((metres) => metres * 100),
      encode: SchemaGetter.transform((cm) => cm / 100),
    }),
  ),
);

export const lengths = {
  input: Schema.Struct({ id: Schema.Int }),
  row: Schema.Struct({
    cm: Schema.FiniteFromString.pipe(Schema.decodeTo(centimetres.schema)),
  }),
};
export const distance = report("distance", lengths);
export const encodedDistance = report("encodedDistance", lengths, {
  rowEncoding: "schema",
});

export const distances = metricView({
  dimensions: {
    cm: Scalar.nullable(centimetres),
    id: Scalar.int8,
    price: Scalar.numeric,
  },
  measures: { count: Scalar.int8 },
}).select({
  dimensions: ["cm"],
  measures: ["count"],
  filters: {
    exact: { field: "cm", op: "eq" },
    min: { field: "cm", op: "gte" },
    lengths: { field: "cm", op: "in" },
    price: { field: "price", op: "eq" },
    id: { field: "id", op: "eq" },
  },
});

export class ReportMiddleware extends HttpApiMiddleware.Service<ReportMiddleware>()(
  "ReportMiddleware",
) {}

export const leaderReport = report("leaders", leaders);
export const dailyReport = report("daily", daily);
export const totalReport = report("total", total);
export const distanceReport = report("distances", distances);

export const api = HttpApi.make("app").add(
  HttpApiGroup.make("analytics")
    .add(
      items.endpoint,
      distance.endpoint,
      encodedDistance.endpoint,
      leaderReport.endpoint,
      totalReport.endpoint,
      dailyReport.endpoint,
      distanceReport.endpoint
        .middleware(ReportMiddleware)
        .prefix("/custom")
        .annotate(OpenApi.Description, "Distances"),
    )
    .prefix("/api"),
);
