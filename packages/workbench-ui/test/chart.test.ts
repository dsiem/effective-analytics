import assert from "node:assert/strict";
import { test } from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { chart, seriesChart } from "../src/index.js";
import { viewScene } from "./view-fixture.js";

test("chart axes use readable intervals rather than fractional trip counts", () => {
  const scene = viewScene((h) =>
    chart(h, {
      title: "Trip counts",
      kind: "area",
      data: [{ label: "Monday", value: 3351 }],
      formatTick: String,
    }),
  );
  const labels = Locator.elements(scene.root)
    .filter((node) => node.tag === "text" || node.tag === "foreignObject")
    .map(Locator.textOf);
  assert.deepEqual(labels, ["0", "1000", "2000", "3000", "4000", "Monday"]);
});

for (const values of [[-10, 0, 20], [-10, -5], [0, 0], [0.05, 0.1], [3]]) {
  test(`chart bars stay within the plot for ${JSON.stringify(values)}`, () => {
    const scene = viewScene((h) =>
      chart(h, {
        title: "Metric",
        kind: "bar",
        data: values.map((value) => ({ label: String(value), value })),
      }),
    );
    const bars = scene.all(
      Locator.and(Locator.tag("rect"), Locator.attr("aria-label")),
    );
    assert.equal(bars.length, values.length);
    for (const bar of bars) {
      const x = Number(bar.attrs?.x);
      const y = Number(bar.attrs?.y);
      const width = Number(bar.attrs?.width);
      const height = Number(bar.attrs?.height);
      assert.ok(width > 0 && height >= 0, "SVG dimensions must be valid");
      assert.ok(x >= 0 && x + width <= 480, "bars fit horizontally");
      assert.ok(y >= 0 && y + height <= 260, "bars fit vertically");
    }
  });
}

test("chart bars extend above and below the same zero baseline", () => {
  const scene = viewScene((h) =>
    chart(h, {
      title: "Net change",
      kind: "bar",
      data: [-10, 0, 20].map((value) => ({ label: String(value), value })),
    }),
  );
  const [negative, zero, positive] = scene.all(
    Locator.and(Locator.tag("rect"), Locator.attr("aria-label")),
  );
  const baseline = Number(zero?.attrs?.y);
  assert.equal(Number(zero?.attrs?.height), 0);
  assert.equal(Number(negative?.attrs?.y), baseline);
  assert.ok(Number(positive?.attrs?.y) < baseline);
  assert.equal(
    Number(positive?.attrs?.y) + Number(positive?.attrs?.height),
    baseline,
  );
});

test("chart points preserve currency precision and use the supplied tick formatter", () => {
  const scene = viewScene((h) =>
    chart(h, {
      title: "Revenue",
      kind: "area",
      data: [{ label: "Monday", value: 1.25 }],
      formatValue: (value) => `$${value.toFixed(2)}`,
      formatTick: (value) => `USD ${value}`,
    }),
  );
  scene.expect(HtmlLocator.role("img", { name: "Revenue" })).toExist();
  scene
    .expect(
      Locator.and(
        Locator.tag("circle"),
        Locator.attr("aria-label", "Monday: $1.25"),
      ),
    )
    .toExist();
  const ticks = scene
    .all(Locator.tag("text"))
    .map(Locator.textOf)
    .filter((label) => label !== "Monday");
  assert.ok(ticks.includes("USD 0"));
  assert.ok(ticks.every((label) => label.startsWith("USD ")));
});

test("empty and fractional charts have finite geometry and scale small values", () => {
  for (const values of [[], [0], [0.05, 0.1]]) {
    const scene = viewScene((h) =>
      chart(h, {
        title: "Metric",
        kind: "area",
        data: values.map((value) => ({ label: String(value), value })),
      }),
    );
    for (const node of Locator.elements(scene.root)) {
      for (const [name, value] of Object.entries(node.attrs ?? {})) {
        if (["x", "y", "x1", "y1", "x2", "y2", "cx", "cy"].includes(name))
          assert.ok(Number.isFinite(Number(value)), `${name} must be finite`);
      }
    }
    const points = scene.all(
      Locator.and(Locator.tag("circle"), Locator.attr("aria-label")),
    );
    assert.equal(points.length, values.length);
    if (values.length === 2)
      assert.ok(
        Math.abs(Number(points[0]?.attrs?.cy) - Number(points[1]?.attrs?.cy)) >
          50,
      );
  }
});

test("a single bar leaves space around it while a requested chart width keeps its scale", () => {
  const draw = (options: { width?: number }) =>
    viewScene((h) =>
      chart(h, {
        ...options,
        title: "Restock",
        kind: "bar",
        data: [{ label: "A1", value: 4 }],
      }),
    );
  const auto = draw({});
  const bar = auto.get(Locator.className("wb-chart-bar"));
  const plot = auto.get(Locator.className("wb-chart-hit-area"));
  assert.ok(Number(bar.attrs?.width) < Number(plot.attrs?.width) / 2);
  draw({ width: 360 })
    .expect(Locator.tag("svg"))
    .toHaveAttribute("viewBox", "0 0 360 260");
});

test("fluid labels stay in disjoint boxes and inspection retains every full reading", () => {
  for (const names of [
    ["A single very long name that occupies most of the available axis"],
    Array.from({ length: 5 }, (_, i) => `Distribution centre in region ${i}`),
    Array.from(
      { length: 12 },
      (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`,
    ),
  ]) {
    for (const kind of ["area", "bar"] as const) {
      const scene = viewScene((h) =>
        chart(h, {
          kind,
          title: "Stock",
          data: names.map((label, value) => ({ label, value })),
        }),
      );
      const boxes = scene.all(Locator.tag("foreignObject"));
      const labels = boxes.map(Locator.textOf);
      assert.equal(labels[0], names[0]);
      assert.equal(labels.at(-1), names.at(-1));
      let right = 0;
      for (const box of boxes) {
        const x = Number(box.attrs?.x),
          width = Number(box.attrs?.width);
        assert.ok(x >= right && width > 0);
        right = x + width;
      }
      assert.ok(right <= 480);
      assert.deepEqual(
        scene
          .all(
            Locator.and(
              Locator.tag(kind === "area" ? "circle" : "rect"),
              Locator.attr("aria-label"),
            ),
          )
          .map((node) => node.attrs?.["aria-label"]),
        names.map((label, value) => `${label}: ${value}`),
      );
      scene
        .expect(HtmlLocator.label("Inspect Stock"))
        .toHaveAttribute("max", String(names.length - 1));
    }
  }
});

test("the public report chart compares two measures across a sparse timeline", () => {
  const days = [
    { day: "2026-07-15", actual: 0.01, target: 0.05 },
    { day: "2026-07-02", actual: null, target: 0.1 },
    { day: "2026-07-01", actual: 0, target: 0.05 },
  ];
  const scene = viewScene((h) =>
    seriesChart(h, days, {
      title: "Shipping loss by day",
      kind: "line",
      label: (row) => row.day,
      time: (row) => Date.parse(row.day),
      maxGapMs: 86400000,
      series: [
        { name: "Actual", value: (row) => row.actual },
        { name: "Target", value: (row) => row.target },
      ],
      showDataTable: true,
    }),
  );
  const nodes = Locator.elements(scene.root);
  const points = nodes.filter(
    (node) => node.tag === "circle" && node.attrs?.["aria-label"],
  );
  const targets = points.filter((node) =>
    node.attrs?.["aria-label"]?.includes("Target"),
  );
  const [first, second, last] = targets.map((node) => Number(node.attrs?.cx));
  assert.ok(first !== undefined && second !== undefined && last !== undefined);
  assert.ok(Math.abs((last - first) / (second - first) - 14) < 0.001);
  const labelCenters = nodes
    .filter((node) => node.tag === "foreignObject")
    .map(({ attrs }) => Number(attrs?.x) + Number(attrs?.width) / 2);
  assert.deepEqual(labelCenters, [first, last]);
  assert.deepEqual(
    points.map((node) => node.attrs?.["aria-label"]),
    [
      "2026-07-01, Actual: 0",
      "2026-07-15, Actual: 0.01",
      "2026-07-01, Target: 0.05",
      "2026-07-02, Target: 0.1",
      "2026-07-15, Target: 0.05",
    ],
  );
  const lines = nodes.filter((node) => node.tag === "polyline");
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.attrs?.points?.split(" ").length, 2);
  assert.deepEqual(nodes.filter((n) => n.tag === "li").map(Locator.textOf), [
    "Actual",
    "Target",
  ]);
  assert.equal(
    nodes.find((n) => n.tag === "input")?.attrs?.["aria-valuetext"],
    "2026-07-01: Actual: 0, Target: 0.05",
  );
  assert.deepEqual(nodes.filter((n) => n.tag === "td").map(Locator.textOf), [
    "0",
    "0.05",
    "No data",
    "0.1",
    "0.01",
    "0.05",
  ]);
  assert.deepEqual(
    nodes.filter((n) => n.tag === "summary").map(Locator.textOf),
    ["View chart data"],
  );
  assert.equal(days[0]?.day, "2026-07-15");
});

test("a missing observation interrupts an area and keeps the measured zero", () => {
  const scene = viewScene((h) =>
    chart(h, {
      title: "Temperature",
      kind: "area",
      data: [0.05, 0.1, null, 0, 0.05].map((value, i) => ({
        label: String(i),
        value,
      })),
    }),
  );
  const nodes = Locator.elements(scene.root);
  const areas = nodes.filter((node) => node.tag === "polygon");
  assert.equal(areas.length, 2);
  assert.deepEqual(
    nodes
      .filter((node) => node.tag === "circle" && node.attrs?.["aria-label"])
      .map((node) => node.attrs?.["aria-label"]),
    ["0: 0.05", "1: 0.1", "3: 0", "4: 0.05"],
  );
  assert.deepEqual(
    nodes
      .filter(
        (node) => node.tag === "text" && node.attrs?.["text-anchor"] === "end",
      )
      .map(Locator.textOf),
    ["0", "0.05", "0.1"],
  );
});

test("grouped bars split each category slot between the two measures", () => {
  const scene = viewScene((h) =>
    seriesChart(h, [{ label: "Q1", actual: -3, plan: 1 }], {
      title: "Margin",
      kind: "bar",
      label: (row) => row.label,
      series: [
        { name: "Actual", value: (row) => row.actual },
        { name: "Plan", value: (row) => row.plan },
      ],
    }),
  );
  const nodes = Locator.elements(scene.root);
  const [actual, plan] = nodes.filter(
    (node) => node.attrs?.class === "wb-chart-bar",
  );
  assert.ok(actual && plan);
  assert.equal(
    Number(actual.attrs?.x) + Number(actual.attrs?.width),
    Number(plan.attrs?.x),
  );
  assert.ok(Number(actual.attrs?.y) > Number(plan.attrs?.y));
});

test("time-axis links stay with the original rows after sorting and dropping invalid dates", () => {
  const scene = viewScene((h) =>
    seriesChart(
      h,
      [
        { id: "last", t: 10 },
        { id: "bad", t: NaN },
        { id: "first", t: 0 },
        { id: "middle", t: 2 },
      ],
      {
        kind: "line",
        title: "Production",
        label: () => "Same label",
        time: (r) => r.t,
        value: () => 1,
        action: (r) => ({
          key: r.id,
          href: "/rows/" + r.id,
          label: "Open " + r.id,
        }),
      },
    ),
  );
  const hits = scene.all(Locator.className("wb-chart-action"));
  assert.deepEqual(
    hits.map((hit) => hit.attrs?.href),
    ["/rows/first", "/rows/middle", "/rows/last"],
  );
  assert.deepEqual(
    hits.map((hit) => hit.attrs?.["aria-label"]),
    ["Open first", "Open middle", "Open last"],
  );
  const boxes = scene
    .all(Locator.tag("foreignObject"))
    .filter((node) => Locator.textOf(node) === "");
  // The first gap is one-fifth of the plot width. Its midpoint ends the first target.
  assert.equal(Number(boxes[0]!.attrs?.width), (480 - 56 - 32) / 10);
  assert.equal(scene.all(Locator.tag("a")).length, 6);
  scene.expect(Locator.tag("svg")).toHaveAttribute("role", "group");
});

test("simple charts can mix links and passive observations without showing a second table", () => {
  const scene = viewScene((h) =>
    chart(h, {
      title: "Stock",
      kind: "bar",
      showDataTable: false,
      data: [
        { id: 1, label: "A", value: 8 },
        { id: 2, label: "B", value: null },
      ],
      action: (row) =>
        row.value === null ? undefined : { href: "/bins/" + row.id },
    }),
  );
  scene.expect(Locator.tag("a")).toHaveAttribute("href", "/bins/1");
  scene.expect(Locator.tag("a")).toHaveAttribute("aria-label", "A: 8");
  assert.equal(scene.all(Locator.tag("details")).length, 0);
});
