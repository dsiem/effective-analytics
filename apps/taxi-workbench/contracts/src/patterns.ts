import { Schema } from "effect";

// Each boundary is the inclusive lower edge of the next band.
export const edges = {
  distance: [1, 2, 3, 4, 5, 6, 10],
  fare: [6, 9, 12, 15, 18, 21, 30],
  duration: [5, 10, 15, 20, 25, 30, 45],
} as const;

export type Dimension = keyof typeof edges;

export function bandIndex(field: Dimension, value: number) {
  const index = edges[field].findIndex((edge) => value < edge);
  return index < 0 ? edges[field].length : index;
}

const band = (field: Dimension) =>
  Schema.Natural.check(Schema.isLessThanOrEqualTo(edges[field].length));

export const Pattern = Schema.Struct({
  distanceBand: band("distance"),
  fareBand: band("fare"),
  durationBand: band("duration"),
  trips: Schema.Natural,
  revenue: Schema.Finite,
  miles: Schema.Finite,
  minutes: Schema.Finite,
});
export type Pattern = typeof Pattern.Type;
export const Patterns = Schema.Array(Pattern);
