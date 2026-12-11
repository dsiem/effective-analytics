import assert from "node:assert/strict";
import { test } from "node:test";
import { View } from "effect/ui";
import { recordGrid } from "@effective-analytics/table";
import { metricChange, metricGrid, seriesChart } from "../src/index.js";
import { render, elements } from "./view-fixture.js";
const matching = (node: View.Content<never>, tag: string) =>
  elements(node)
    .filter((child) => child.tag === tag)
    .map(View.textOf);

test("comparison KPIs show the reference, units and direction of change", () => {
  const grid = render((h) =>
    metricGrid(h, { minutes: 9.5 }, [
      {
        label: "Trip time",
        detail: "90th percentile",
        value: ({ minutes }) => ({
          current: minutes,
          reference: 10,
          referenceLabel: "Last week",
          better: "lower",
          formatValue: (value) => `${value} min`,
        }),
      },
    ]),
  );
  assert.deepEqual(matching(grid, "p"), [
    "9.5 min",
    "−0.5 min Favorable Last week: 10 min",
    "90th percentile",
  ]);
  for (const [current, better, expected] of [
    [0.1, "higher", "+0.1 Favorable"],
    [0.1, "lower", "+0.1 Unfavorable"],
    [0, "higher", "0 Equal"],
    [-2, "neutral", "−2"],
  ] as const) {
    const change = render((h) =>
      metricChange(h, {
        current,
        reference: 0,
        referenceLabel: "Start",
        better,
      }),
    );
    assert.equal(View.textOf(View.toNode(change)), expected);
  }
});
test("a station report uses the same readings for a temperature chart and a threshold table", () => {
  const readings = [
    { sensor: "Ridge", celsius: -2.5 },
    { sensor: "Valley", celsius: 3.1 },
  ];
  const degrees = (value: number) => `${value.toFixed(1)} °C`;
  const grid = render((h) =>
    metricGrid(h, { low: -2.5, stations: 2 }, [
      {
        label: "Minimum temperature",
        value: ({ low }) => degrees(low),
        detail: ({ stations }) => `Across ${stations} stations`,
      },
    ]),
  );
  assert.deepEqual(matching(grid, "h2"), ["Minimum temperature"]);
  assert.deepEqual(matching(grid, "p"), ["-2.5 °C", "Across 2 stations"]);

  const chart = render((h) =>
    seriesChart(h, readings, {
      title: "Temperature by station",
      kind: "bar",
      label: (row) => row.sensor,
      value: (row) => row.celsius,
      formatValue: degrees,
    }),
  );
  assert.deepEqual(
    elements(chart)
      .filter((node) => node.tag !== "input" && node.attrs["aria-label"])
      .map((node) => node.attrs["aria-label"]),
    ["Temperature by station", "Ridge: -2.5 °C", "Valley: 3.1 °C"],
  );

  const table = render((h) =>
    recordGrid(h, readings, {
      caption: "Freeze risk",
      key: (row) => row.sensor,
      headers: ["Station", "Status"],
      cells: (row) => [row.sensor, row.celsius <= 0 ? "Freezing" : "Clear"],
    }),
  );
  assert.deepEqual(matching(table, "caption"), ["Freeze risk"]);
  assert.deepEqual(matching(table, "th"), ["Station", "Status"]);
  assert.deepEqual(matching(table, "td"), [
    "Ridge",
    "Freezing",
    "Valley",
    "Clear",
  ]);
});
