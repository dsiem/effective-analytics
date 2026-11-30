import assert from "node:assert/strict";
import { test } from "node:test";
import { View } from "@effect/ui";
import { metricGrid, recordTable, seriesChart } from "../src/index.js";
import { render, elements } from "./view-fixture.js";
const matching = (node: View.Content<never>, tag: string) =>
  elements(node)
    .filter((child) => child.tag === tag)
    .map(View.textOf);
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
    recordTable(h, readings, {
      caption: "Freeze risk",
      key: (row) => row.sensor,
      columns: [
        { header: "Station", cell: (row) => row.sensor },
        {
          header: "Status",
          cell: (row) => (row.celsius <= 0 ? "Freezing" : "Clear"),
        },
      ],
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
