import { Component, Mount } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { formatCompactNumber, formatInteger } from "./format.js";
import type { H } from "./primitives.js";

// The snapshot's SVG vocabulary omits <title>. Keep native hover text and the SVG namespace.
function setSvgTitle(node: SVGElement, { label }: { readonly label: string }) {
  let title = node.querySelector<SVGTitleElement>(":scope > title");
  if (!title) {
    title = node.ownerDocument.createElementNS(
      "http://www.w3.org/2000/svg",
      "title",
    );
    node.prepend(title);
  }
  title.textContent = label;
}
const SvgTitle = Mount.make(
  "SvgTitle",
  {
    args: { label: Schema.String },
    paint: setSvgTitle,
  },
  (node: SVGElement, _args, changes) =>
    Stream.runForEach(changes, (args) =>
      Effect.sync(() => setSvgTitle(node, args)),
    ).pipe(Effect.as(Component.noop)),
);
export const chart = <Message>(
  h: H<Message>,
  {
    data,
    title,
    kind,
    formatValue = formatInteger,
    formatTick = formatCompactNumber,
    width = 700,
  }: {
    readonly data: ReadonlyArray<{
      readonly label: string;
      readonly value: number;
    }>;
    readonly title: string;
    readonly kind: "area" | "bar";
    readonly width?: number;
    readonly formatValue?: (value: number) => string;
    readonly formatTick?: (value: number) => string;
  },
) => {
  const low = Math.min(0, ...data.map((row) => row.value));
  const high = Math.max(0, ...data.map((row) => row.value));
  // Round the domain to readable axis intervals while retaining zero and signed values.
  const target = (high - low || 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step =
    ([1, 2, 5, 10].find((factor) => factor * magnitude >= target) ?? 10) *
    magnitude;
  const min = Math.floor(low / step) * step;
  const max = high === low ? min + step : Math.ceil(high / step) * step;
  const range = max - min;
  const ticks = Array.from(
    { length: Math.round(range / step) + 1 },
    (_, index) => min + index * step,
  );
  const plotWidth = width - 88;
  const x = (i: number) =>
    56 +
    (kind === "bar" || data.length === 1
      ? ((i + 0.5) * plotWidth) / data.length
      : (i * plotWidth) / (data.length - 1));
  const y = (value: number) => 215 - ((value - min) / range) * 180;
  const baseline = y(0);
  const barWidth = Math.max(1, plotWidth / Math.max(1, data.length) - 5);
  const points = data.map((row, i) => `${x(i)},${y(row.value)}`).join(" ");
  return h.svg
    .attr("viewBox", `0 0 ${width} 260`)
    .attr("role", "img")
    .attr("aria-label", title)
    .class("chart")
    .onMount(SvgTitle({ label: title }))
    .children(
      ...ticks.flatMap((value) => [
        h.line
          .attr("x1", "56")
          .attr("x2", String(width - 20))
          .attr("y1", String(y(value)))
          .attr("y2", String(y(value)))
          .class("chart-grid"),
        h.svgText
          .attr("x", "48")
          .attr("text-anchor", "end")
          .attr("y", String(y(value) + 4))
          .class("chart-tick")
          .attr("font-size", "11")
          .children(formatTick(value)),
      ]),
      h.line
        .attr("x1", "56")
        .attr("x2", String(width - 20))
        .attr("y1", String(baseline))
        .attr("y2", String(baseline))
        .attr("stroke", "var(--border, #e4e7ee)"),
      ...(kind === "area" && data.length
        ? [
            h.polygon
              .attr(
                "points",
                `${x(0)},${baseline} ${points} ${x(data.length - 1)},${baseline}`,
              )
              .attr("fill", "var(--chart-color, #4f46e5)")
              .attr("opacity", "0.08"),
            h.polyline
              .attr("points", points)
              .attr("fill", "none")
              .class("chart-line")
              .attr("stroke-width", "2.5"),
          ]
        : []),
      ...data.map((row, i) =>
        kind === "bar"
          ? h.rect
              .attr("x", String(x(i) - barWidth / 2))
              .attr("y", String(Math.min(baseline, y(row.value))))
              .attr("width", String(barWidth))
              .attr("height", String(Math.abs(baseline - y(row.value))))
              .attr("rx", "3")
              .class("chart-bar")
              .attr("fill", "var(--chart-color, #4f46e5)")
              .attr("aria-label", `${row.label}: ${formatValue(row.value)}`)
              .onMount(
                SvgTitle({ label: `${row.label}: ${formatValue(row.value)}` }),
              )
          : h.circle
              .attr("cx", String(x(i)))
              .attr("cy", String(y(row.value)))
              .attr("r", data.length > 8 ? "2.5" : "4")
              .class("chart-point")
              .attr("fill", "var(--chart-color, #4f46e5)")
              .attr("aria-label", `${row.label}: ${formatValue(row.value)}`)
              .onMount(
                SvgTitle({ label: `${row.label}: ${formatValue(row.value)}` }),
              ),
      ),
      ...data.flatMap((row, index) =>
        index % Math.max(1, Math.ceil(data.length / 6)) === 0
          ? [
              h.svgText
                .attr("x", String(x(index)))
                .attr("y", "245")
                .class("chart-tick")
                .attr("font-size", "12")
                .attr("text-anchor", "middle")
                .children(row.label),
            ]
          : [],
      ),
    );
};
