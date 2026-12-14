import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { GenieContext } from "@effective-analytics/taxi-contracts/genie";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import {
  dailyChartContext,
  hourlyChartContext,
  overviewContext,
  zonesChartContext,
} from "../src/features/overview/context";
import { init } from "../src/features/overview/model";

const overview: Overview = {
  summary: {
    trips: 730,
    revenue: 7300,
    avg_fare: 10,
    avg_distance: 1,
    avg_duration: 10,
  },
  daily: Array.from({ length: 730 }, (_, index) => ({
    day: new Date(Date.UTC(2016, 0, 1 + index)).toISOString().slice(0, 10),
    trips: 1,
    revenue: 10,
  })),
  hourly: [],
  zones: [],
  queriedAt: "2018-01-01T00:00:00.000Z",
};

function contexts(data: Overview) {
  return [
    overviewContext(init(), AsyncResult.success(data)),
    dailyChartContext("Trips by pickup date", data, "trips"),
  ];
}

test("page and chart Genie snapshots include every fitting day and identify the coverage of longer series", () => {
  for (const rows of [overview.daily.slice(0, 60), overview.daily]) {
    for (const context of contexts({ ...overview, daily: rows })) {
      assert.ok(Schema.is(GenieContext)(context));
      const snapshot = JSON.parse(context.data ?? "");
      const kept = snapshot.daily.length;
      if (rows.length === 60) assert.equal(kept, rows.length);
      else assert.ok(kept > 0 && kept < rows.length);
      assert.deepEqual(snapshot.daily, rows.slice(-kept));
      assert.equal(snapshot.dailyCoverage.recordedDays, rows.length);
      assert.equal(snapshot.dailyCoverage.from, rows[0]?.day);
      assert.equal(snapshot.dailyCoverage.to, rows.at(-1)?.day);
    }
  }
});

test("oversized overview fields still produce a valid summary for Genie", () => {
  const data = { ...overview, queriedAt: "x".repeat(25_000) };
  for (const context of [
    ...contexts(data),
    hourlyChartContext(data, "trips"),
    zonesChartContext(data, "trips"),
  ]) {
    assert.ok(Schema.is(GenieContext)(context));
    assert.deepEqual(JSON.parse(context.data ?? ""), {
      scope: "summary-only",
      summary: overview.summary,
      recordedDays: overview.daily.length,
    });
  }
});

test("Genie keeps the selected day outside recent coverage and ranks ZIPs by the displayed metric", () => {
  const zones = Array.from({ length: 6 }, (_, index) => ({
    zip: String(10001 + index),
    trips: 6 - index,
    revenue: 10 * (index + 1),
    avg_fare: (10 * (index + 1)) / (6 - index),
  }));
  const data = { ...overview, zones };
  const day = data.daily[0]!.day;
  const page = overviewContext(
    { ...init(), series: "revenue", day },
    AsyncResult.success(data),
  );
  const snapshot = JSON.parse(page.data ?? "");
  assert.equal(snapshot.metric, "revenue");
  assert.deepEqual(snapshot.selectedDay, data.daily[0]);
  assert.deepEqual(snapshot.topPickupZIPs, zones.toReversed().slice(0, 5));
  assert.deepEqual(
    JSON.parse(zonesChartContext(data, "revenue").data ?? "").topPickupZIPs,
    snapshot.topPickupZIPs,
  );
  assert.deepEqual(
    JSON.parse(zonesChartContext(data, "trips").data ?? "").topPickupZIPs,
    zones.slice(0, 5),
  );
});
