import { Component, Mount } from "effect/ui";
import { Effect, Schema, Stream } from "effect";
import { formatCompactNumber, formatInteger } from "./format.js";
import type { H } from "./primitives.js";

const plotLeft = 56;
const plotTop = 35;
const plotBottom = 215;

const Reading = Schema.Struct({
  x: Schema.Number,
  label: Schema.String,
  value: Schema.String,
});
const readingText = ({ label, value }: typeof Reading.Type) =>
  `${label}: ${value}`;

const ChartHover = Mount.make(
  "ChartHover",
  { args: { readings: Schema.Array(Reading) } },
  (frame: HTMLDivElement, initial, changes) =>
    Effect.gen(function* () {
      const plot = frame.querySelector<SVGRectElement>(".wb-chart-hit-area");
      const guide = frame.querySelector<SVGLineElement>(".wb-chart-guide");
      const control = frame.querySelector("input");
      const tooltip = frame.querySelector<HTMLDivElement>(".wb-chart-tooltip");
      if (!plot || !guide || !control || !tooltip) return Component.noop;

      let readings = initial.readings;
      let pointerIndex: number | undefined;
      let activeIndex: number | undefined;
      const controlIsFocused = () =>
        frame.ownerDocument.activeElement === control;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };

      const show = (index: number | undefined) => {
        activeIndex = index;
        const reading = index === undefined ? undefined : readings[index];
        tooltip.hidden = !reading;
        guide.setAttribute("visibility", reading ? "visible" : "hidden");
        if (!reading) return;

        guide.setAttribute("x1", String(reading.x));
        guide.setAttribute("x2", String(reading.x));
        tooltip.toggleAttribute(
          "data-align-left",
          reading.x >= plotLeft + plot.width.baseVal.value / 2,
        );
        tooltip.textContent = readingText(reading);
      };

      const updateControl = () => {
        const reading = readings[control.valueAsNumber];
        if (reading)
          control.setAttribute("aria-valuetext", readingText(reading));
      };

      const inspectWithKeyboard = () => {
        updateControl();
        show(control.valueAsNumber);
      };
      const leaveChart = () => {
        pointerIndex = undefined;
        if (!controlIsFocused()) show(undefined);
      };

      plot.addEventListener(
        "pointermove",
        (event) => {
          if (event.pointerType === "touch") return;
          const first = readings[0];
          const last = readings.at(-1);
          const bounds = plot.getBoundingClientRect();
          if (!first || !last || bounds.width <= 0) return;
          const x =
            plotLeft +
            ((event.clientX - bounds.left) / bounds.width) *
              plot.width.baseVal.value;
          const centerSpan = last.x - first.x;
          const nearest =
            centerSpan === 0
              ? 0
              : Math.round(
                  ((x - first.x) / centerSpan) * (readings.length - 1),
                );
          pointerIndex = Math.max(0, Math.min(readings.length - 1, nearest));
          if (controlIsFocused() && control.valueAsNumber !== pointerIndex) {
            control.valueAsNumber = pointerIndex;
            updateControl();
          }
          if (pointerIndex !== activeIndex) show(pointerIndex);
        },
        options,
      );
      frame.addEventListener("pointerleave", leaveChart, options);
      frame.addEventListener("pointercancel", leaveChart, options);
      control.addEventListener("focus", inspectWithKeyboard, options);
      control.addEventListener("input", inspectWithKeyboard, options);
      control.addEventListener("blur", () => show(pointerIndex), options);
      frame.ownerDocument.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape" || activeIndex === undefined) return;
          pointerIndex = undefined;
          show(undefined);
        },
        options,
      );

      yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()));
      yield* Stream.runForEach(changes, ({ readings: next }) =>
        Effect.sync(() => {
          readings = next;
          pointerIndex = undefined;
          updateControl();
          show(
            controlIsFocused() && activeIndex !== undefined
              ? control.valueAsNumber
              : undefined,
          );
        }),
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);

export const chart = <Message>(
  h: H<Message>,
  {
    data,
    title,
    kind,
    formatValue = formatInteger,
    formatTick = formatCompactNumber,
    width: preferredWidth,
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
  const width = preferredWidth ?? 480;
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
  const plotWidth = width - plotLeft - 32;
  const x = (i: number) =>
    plotLeft +
    (kind === "bar" || data.length === 1
      ? ((i + 0.5) * plotWidth) / data.length
      : (i * plotWidth) / (data.length - 1));
  const y = (value: number) =>
    plotBottom - ((value - min) / range) * (plotBottom - plotTop);
  const baseline = y(0);
  const slot = plotWidth / Math.max(1, data.length);
  const barWidth = Math.max(
    1,
    preferredWidth === undefined ? Math.min(48, slot * 0.68) : slot - 5,
  );
  const readings = data.map((row, i) => ({
    x: x(i),
    y: y(row.value),
    label: row.label,
    value: formatValue(row.value),
  }));
  const points = readings.map(({ x, y }) => `${x},${y}`).join(" ");
  const wrap =
    preferredWidth === undefined &&
    readings.some(({ label }) => label.length > 2);
  const stride = Math.max(1, Math.ceil(readings.length / 6));
  const last = readings.length - 1;
  const labels =
    wrap && readings.length > 6
      ? readings.filter(
          (_, i) =>
            i === 0 ||
            i === Math.round(last / 3) ||
            i === Math.round((2 * last) / 3) ||
            i === last,
        )
      : readings.filter((_, i) => i % stride === 0);
  const svg = h.svg
    .attr("viewBox", `0 0 ${width} ${wrap ? 282 : 260}`)
    .attr("role", "img")
    .attr("aria-label", title)
    .class("wb-chart")
    .children(
      ...ticks.flatMap((value) => [
        h.line
          .attr("x1", String(plotLeft))
          .attr("x2", String(width - 20))
          .attr("y1", String(y(value)))
          .attr("y2", String(y(value)))
          .class("wb-chart-grid"),
        h.svgText
          .attr("x", "48")
          .attr("text-anchor", "end")
          .attr("y", String(y(value) + 4))
          .class("wb-chart-tick")
          .attr("font-size", "11")
          .children(formatTick(value)),
      ]),
      h.line
        .attr("x1", String(plotLeft))
        .attr("x2", String(width - 20))
        .attr("y1", String(baseline))
        .attr("y2", String(baseline))
        .attr("stroke", "var(--wb-border, currentColor)"),
      ...(kind === "area" && data.length
        ? [
            h.polygon
              .attr(
                "points",
                `${x(0)},${baseline} ${points} ${x(data.length - 1)},${baseline}`,
              )
              .attr("fill", "var(--wb-chart-color, currentColor)")
              .attr("opacity", "0.08"),
            h.polyline
              .attr("points", points)
              .attr("fill", "none")
              .class("wb-chart-line")
              .attr("stroke-width", "2.5"),
          ]
        : []),
      ...readings.map((reading) =>
        kind === "bar"
          ? h.rect
              .attr("x", String(reading.x - barWidth / 2))
              .attr("y", String(Math.min(baseline, reading.y)))
              .attr("width", String(barWidth))
              .attr("height", String(Math.abs(baseline - reading.y)))
              .attr("rx", "3")
              .class("wb-chart-bar")
              .attr("fill", "var(--wb-chart-color, currentColor)")
              .attr("aria-label", readingText(reading))
          : h.circle
              .attr("cx", String(reading.x))
              .attr("cy", String(reading.y))
              .attr("r", data.length > 8 ? "2.5" : "4")
              .class("wb-chart-point")
              .attr("fill", "var(--wb-chart-color, currentColor)")
              .attr("aria-label", readingText(reading)),
      ),
      ...labels.map(({ x, label }, index) => {
        if (!wrap)
          return h.svgText
            .attr("x", String(x))
            .attr("y", "245")
            .class("wb-chart-tick")
            .attr("font-size", "12")
            .attr("text-anchor", "middle")
            .children(label);

        // A box ends halfway to its neighbour. HTML inside the SVG wraps
        // using the actual font and ellipsizes without measuring on mount.
        const previous = labels[index - 1];
        const next = labels[index + 1];
        const half = Math.min(
          previous ? (x - previous.x) / 2 : width,
          next ? (next.x - x) / 2 : width,
        );
        const left = Math.max(0, x - half);
        const right = Math.min(width, x + half);
        return h.foreignObject
          .attr("x", String(left + 3))
          .attr("width", String(right - left - 6))
          .attr("y", "223")
          .attr("height", "56")
          .children(
            h.div.class("wb-chart-tick wb-chart-label").children(label),
          );
      }),
      ...(readings.length
        ? [
            h.g
              .key("chart-interaction")
              .attr("aria-hidden", "true")
              .children(
                h.line
                  .class("wb-chart-guide")
                  .attr("y1", String(plotTop))
                  .attr("y2", String(plotBottom))
                  .attr("visibility", "hidden"),
                h.rect
                  .class("wb-chart-hit-area")
                  .attr("x", String(plotLeft))
                  .attr("y", String(plotTop))
                  .attr("width", String(plotWidth))
                  .attr("height", String(plotBottom - plotTop))
                  .attr("fill", "transparent")
                  .attr("pointer-events", "all"),
              ),
          ]
        : []),
    );
  const frame = h.div
    .class("wb-chart-frame")
    .attr("data-wb-fluid", preferredWidth === undefined ? "" : undefined);
  const first = readings[0];
  if (!first) return frame.children(svg);

  return frame.onMount(ChartHover({ readings })).children(
    svg,
    h.input
      .class("wb-chart-inspector wb-visually-hidden")
      .attr("type", "range")
      .attr("min", "0")
      .attr("max", String(readings.length - 1))
      .attr("value", "0")
      .attr("aria-label", `Inspect ${title}`)
      .attr("aria-valuetext", readingText(first)),
    h.div.class("wb-chart-tooltip").attr("role", "tooltip").attr("hidden", ""),
  );
};
