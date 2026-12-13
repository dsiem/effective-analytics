import { Schema } from "effect";
import { HttpApi, HttpApiGroup } from "effect/http-api";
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

export const api = HttpApi.make("app").add(
  HttpApiGroup.make("analytics").add(items, leaders, total).prefix("/api"),
);
