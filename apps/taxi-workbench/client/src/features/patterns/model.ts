import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import {
  edges,
  type Dimension,
  type Pattern,
} from "@effective-analytics/taxi-contracts/patterns";
import type { TripRefinement } from "@effective-analytics/taxi-contracts/trips";

const band = (field: Dimension) =>
  Schema.optionalKey(
    Schema.NumberFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 0, maximum: edges[field].length }),
    ),
  );

export const ChartMetric = Schema.Literals(["trips", "revenue"]);
export const Settings = Schema.Struct({
  distanceBand: band("distance"),
  fareBand: band("fare"),
  durationBand: band("duration"),
  metric: Schema.optionalKey(ChartMetric),
});
export type Settings = typeof Settings.Type;

export const Message = UiSchema.TaggedEnum({
  Changed: { settings: Settings },
  Cancel: {},
  FiltersChanged: {},
  Retry: {},
});
export type Message = typeof Message.Type;

export const bands = (field: Dimension) =>
  Array.from({ length: edges[field].length + 1 }, (_, index) => index);

export function rangeLabel(field: Dimension, index: number) {
  const lower = edges[field][index - 1];
  const upper = edges[field][index];
  return lower === undefined
    ? `<${upper}`
    : upper === undefined
      ? `${lower}+`
      : `${lower}–${upper}`;
}

export function refinement(settings: Settings): TripRefinement {
  const filters: TripRefinement["filters"][number][] = [];
  for (const field of ["distance", "fare", "duration"] as const) {
    const index = settings[`${field}Band`];
    if (index === undefined) continue;
    const lower = edges[field][index - 1];
    const upper = edges[field][index];
    if (lower !== undefined)
      filters.push({ field, op: "gte", values: [String(lower)] });
    if (upper !== undefined)
      filters.push({ field, op: "lt", values: [String(upper)] });
  }
  return { match: "all", filters, sorts: [] };
}

const totals = () => ({ trips: 0, revenue: 0, miles: 0, minutes: 0 });
export type Totals = ReturnType<typeof totals>;

function add(sum: Totals, group: Pattern) {
  sum.trips += group.trips;
  sum.revenue += group.revenue;
  sum.minutes += group.minutes;
  sum.miles += group.miles;
}

// Each chart keeps its own alternatives visible and filters the other chart.
export function breakdown(groups: readonly Pattern[], settings: Settings) {
  const matrix = bands("fare").map(() => bands("distance").map(totals));
  const durations = bands("duration").map(totals);
  const all = totals();
  const selected = totals();
  for (const group of groups) {
    const { fareBand, distanceBand, durationBand } = group;
    const inMatrix =
      (settings.fareBand === undefined || settings.fareBand === fareBand) &&
      (settings.distanceBand === undefined ||
        settings.distanceBand === distanceBand);
    const inDuration =
      settings.durationBand === undefined ||
      settings.durationBand === durationBand;
    add(all, group);
    if (inMatrix) add(durations[durationBand]!, group);
    if (inDuration) add(matrix[fareBand]![distanceBand]!, group);
    if (inMatrix && inDuration) add(selected, group);
  }
  return { matrix, durations, all, selected };
}
