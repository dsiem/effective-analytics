import assert from "node:assert/strict";
import { test } from "node:test";
import { bandIndex, edges } from "@effective-analytics/taxi-contracts/patterns";
import {
  decodeRefinement,
  refineTrips,
} from "@effective-analytics/taxi-contracts/trips";
import { patterns, trips } from "../demo/fixtures";
import { breakdown, refinement } from "../src/features/patterns/model";
import { trip } from "./trip-fixture";

test("each range links to exactly the trips it counts, including both open ends", () => {
  for (const field of ["distance", "fare", "duration"] as const) {
    const values = edges[field].flatMap((edge) => [
      edge - 0.01,
      edge,
      edge + 0.01,
    ]);
    const rows = values.map((value) => ({ ...trip, [field]: value }));
    for (let index = 0; index <= edges[field].length; index++) {
      const rule = refinement({ [`${field}Band`]: index });
      const matching = refineTrips(
        rows,
        decodeRefinement(JSON.stringify(rule)),
      );
      assert.deepEqual(
        matching,
        rows.filter((row) => bandIndex(field, row[field]) === index),
      );
    }
  }
});

test("each chart filters the other while totals and the explorer use the intersection", () => {
  const groups = patterns(trips);
  const settings = { fareBand: 4, distanceBand: 4, durationBand: 2 };
  const { matrix, durations, selected, all } = breakdown(groups, settings);
  const matching = refineTrips(trips, refinement(settings));
  assert.equal(all.trips, trips.length);
  assert.equal(
    matrix.flat().reduce((sum, cell) => sum + cell.trips, 0),
    trips.filter((t) => t.duration >= 10 && t.duration < 15).length,
  );
  assert.equal(
    durations.reduce((sum, cell) => sum + cell.trips, 0),
    trips.filter(
      (t) => t.distance >= 4 && t.distance < 5 && t.fare >= 15 && t.fare < 18,
    ).length,
  );
  assert.ok(matching.length > 0);
  assert.equal(selected.trips, matching.length);
  assert.equal(
    selected.revenue,
    matching.reduce((sum, t) => sum + t.fare, 0),
  );
  assert.equal(
    selected.minutes,
    matching.reduce((sum, t) => sum + t.duration, 0),
  );
  assert.equal(breakdown(groups, { distanceBand: 7 }).selected.trips, 0);
});
