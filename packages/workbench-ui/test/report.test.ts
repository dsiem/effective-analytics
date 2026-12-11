import assert from "node:assert/strict";
import { test } from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { recordGrid } from "@effective-analytics/table";
import { metricChange, metricGrid, seriesChart } from "../src/index.js";
import { viewScene } from "./view-fixture.js";

test("a station report uses the same readings for a temperature chart and a threshold table", () => {
  const readings = [
    { sensor: "Ridge", celsius: -2.5 },
    { sensor: "Valley", celsius: 3.1 },
  ];
  const degrees = (value: number) => `${value.toFixed(1)} °C`;
  const grid = viewScene((h) =>
    metricGrid(h, { low: -2.5, stations: 2 }, [
      {
        label: "Minimum temperature",
        value: ({ low }) => degrees(low),
        detail: ({ stations }) => `Across ${stations} stations`,
      },
    ]),
  );
  assert.deepEqual(grid.all(Locator.tag("h2")).map(Locator.textOf), [
    "Minimum temperature",
  ]);
  assert.deepEqual(grid.all(Locator.tag("p")).map(Locator.textOf), [
    "-2.5 °C",
    "Across 2 stations",
  ]);

  const chart = viewScene((h) =>
    seriesChart(h, readings, {
      title: "Temperature by station",
      kind: "bar",
      label: (row) => row.sensor,
      value: (row) => row.celsius,
      formatValue: degrees,
    }),
  );
  chart
    .expect(HtmlLocator.role("img", { name: "Temperature by station" }))
    .toExist();
  assert.deepEqual(
    chart
      .all(Locator.and(Locator.tag("rect"), Locator.attr("aria-label")))
      .map((node) => node.attrs?.["aria-label"]),
    ["Ridge: -2.5 °C", "Valley: 3.1 °C"],
  );

  const table = viewScene((h) =>
    recordGrid(h, readings, {
      caption: "Freeze risk",
      key: (row) => row.sensor,
      headers: ["Station", "Status"],
      cells: (row) => [row.sensor, row.celsius <= 0 ? "Freezing" : "Clear"],
    }),
  );
  assert.deepEqual(table.all(Locator.tag("caption")).map(Locator.textOf), [
    "Freeze risk",
  ]);
  assert.deepEqual(table.all(Locator.tag("th")).map(Locator.textOf), [
    "Station",
    "Status",
  ]);
  assert.deepEqual(table.all(Locator.tag("td")).map(Locator.textOf), [
    "Ridge",
    "Freezing",
    "Valley",
    "Clear",
  ]);
});

test("comparison KPIs show the reference, units and direction of change", () => {
  const grid = viewScene((h) =>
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
  assert.deepEqual(grid.all(Locator.tag("p")).map(Locator.textOf), [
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
    const change = viewScene((h) =>
      metricChange(h, {
        current,
        reference: 0,
        referenceLabel: "Start",
        better,
      }),
    );
    assert.equal(Locator.textOf(change.root), expected);
  }
});
