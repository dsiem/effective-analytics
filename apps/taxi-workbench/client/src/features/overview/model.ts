import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import { Schema } from "effect";

export const Series = Schema.Literals(["trips", "revenue"]);
export const Model = Schema.Struct({
  day: Schema.NullOr(Schema.String),
  cancelled: Schema.Boolean,
  series: Series,
});
export type Model = typeof Model.Type;
export const init = (): Model => ({
  day: null,
  cancelled: false,
  series: "trips",
});

export function topZones(zones: Overview["zones"], series: Model["series"]) {
  return zones
    .toSorted((a, b) => b[series] - a[series] || a.zip.localeCompare(b.zip))
    .slice(0, 5);
}
