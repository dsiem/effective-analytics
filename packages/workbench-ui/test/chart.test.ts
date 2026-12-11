import assert from "node:assert/strict";
import { test } from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { chart } from "../src/index.js";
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
    const points = scene.all(Locator.tag("circle"));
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
