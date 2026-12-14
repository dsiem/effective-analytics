import { ChartHover, readingText } from "./chart-inspection.js";
import {
  layoutChart,
  labelReadings,
  plotTop,
  plotBottom,
  plotLeft,
  type ChartRows,
  type ChartOptions,
} from "./chart-data.js";
import type { Child, H } from "./primitives.js";

/** An observation can send an Effect UI message or link to a destination. */
export type ChartAction<Message> = {
  readonly key?: string;
  readonly label?: string;
} & (
  | {
      readonly message: Message;
      readonly pressed?: boolean;
      readonly href?: never;
    }
  | {
      readonly href: string;
      readonly message?: never;
      readonly pressed?: never;
    }
);

function control<Message>(
  h: H<Message>,
  action: ChartAction<Message>,
  label: string,
) {
  return (
    action.href !== undefined
      ? h.a.attr("href", action.href)
      : h.button
          .attr("type", "button")
          .attr(
            "aria-pressed",
            action.pressed === undefined
              ? undefined
              : action.pressed
                ? "true"
                : "false",
          )
          .on("click", action.message)
  ).attr("aria-label", action.label ?? label);
}

export function renderChart<Message>(
  h: H<Message>,
  rows: ReadonlyArray<
    ChartRows[number] & { readonly action?: ChartAction<Message> | undefined }
  >,
  names: readonly string[],
  options: ChartOptions,
  temporal: boolean,
  maxGapMs?: number,
) {
  const { kind, title, width: preferredWidth } = options;
  const valid = temporal
    ? rows
        .filter((row) => Number.isFinite(row.position))
        .sort((a, b) => a.position - b.position)
    : rows;
  const {
    width,
    plotWidth,
    groupWidth,
    baseline,
    y,
    ticks,
    readings,
    formatTick,
  } = layoutChart(valid, names, options);
  const wrap =
    preferredWidth === undefined &&
    readings.some(({ label }) => label.length > 2);
  const labels = labelReadings(readings, wrap, temporal);
  const interactive = valid.some((row) => row.action !== undefined);
  const hits = readings.flatMap((reading, index) => {
    const action = valid[index]!.action;
    if (!action) return [];
    const previous = readings[index - 1];
    const next = readings[index + 1];
    const left = previous ? (previous.x + reading.x) / 2 : plotLeft;
    const right = next ? (reading.x + next.x) / 2 : plotLeft + plotWidth;
    if (right <= left) return [];
    return [
      h.foreignObject
        .key(action.key ?? String(index))
        .attr("x", String(left))
        .attr("width", String(right - left))
        .attr("y", String(plotTop))
        .attr("height", String(plotBottom - plotTop))
        .children(
          control(h, action, readingText(reading))
            .class("wb-chart-action")
            .children(),
        ),
    ];
  });
  const svg = h.svg
    .attr("viewBox", `0 0 ${width} ${wrap ? 282 : 260}`)
    .attr("role", interactive ? "group" : "img")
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
      ...names.map((name, seriesIndex) => {
        const secondary = seriesIndex === 1;
        const seriesColor = secondary
          ? "var(--wb-chart-comparison-color, currentColor)"
          : "var(--wb-chart-color, currentColor)";
        const marks: Child<Message>[] = [];
        let segment: { x: number; y: number }[] = [];
        const finishSegment = () => {
          if (segment.length >= 2) {
            const points = segment.map(({ x, y }) => `${x},${y}`).join(" ");
            if (kind === "area")
              marks.push(
                h.polygon
                  .attr(
                    "points",
                    `${segment[0]!.x},${baseline} ${points} ${segment.at(-1)!.x},${baseline}`,
                  )
                  .attr("fill", seriesColor)
                  .attr("opacity", "0.08"),
              );
            marks.push(
              h.polyline
                .attr("points", points)
                .attr("fill", "none")
                .class("wb-chart-line")
                .attr("stroke-width", "2.5")
                .attr("stroke-dasharray", secondary ? "6 4" : undefined),
            );
          }
          segment = [];
        };
        let previousPosition: number | undefined;
        for (const reading of readings) {
          const cell = reading.cells[seriesIndex]!;
          if (
            cell.y === null ||
            (previousPosition !== undefined &&
              maxGapMs !== undefined &&
              reading.position - previousPosition > maxGapMs)
          )
            finishSegment();
          previousPosition = reading.position;
          if (cell.y === null) continue;
          const label =
            names.length > 1
              ? `${reading.label}, ${name}: ${cell.text}`
              : readingText(reading);
          if (kind === "bar") {
            const barWidth = groupWidth / names.length;
            marks.push(
              h.rect
                .attr(
                  "x",
                  String(reading.x - groupWidth / 2 + barWidth * seriesIndex),
                )
                .attr("y", String(Math.min(baseline, cell.y)))
                .attr("width", String(barWidth))
                .attr("height", String(Math.abs(baseline - cell.y)))
                .attr("rx", "3")
                .class("wb-chart-bar")
                .attr("fill", seriesColor)
                .attr("fill-opacity", secondary ? "0.55" : undefined)
                .attr("aria-label", label),
            );
          } else {
            segment.push({ x: reading.x, y: cell.y });
            marks.push(
              h.circle
                .attr("cx", String(reading.x))
                .attr("cy", String(cell.y))
                .attr("r", readings.length > 8 ? "2.5" : "4")
                .class("wb-chart-point")
                .attr("fill", seriesColor)
                .attr("aria-label", label),
            );
          }
        }
        finishSegment();
        return h.g
          .attr("data-wb-chart-series", String(seriesIndex))
          .children(marks);
      }),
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
          previous ? (x - previous.x) / 2 : x,
          next ? (next.x - x) / 2 : width - x,
        );
        return h.foreignObject
          .attr("x", String(x - half + 3))
          .attr("width", String(2 * half - 6))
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
              .class("wb-chart-interaction")
              .attr("aria-hidden", interactive ? undefined : "true")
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
                ...hits,
                h.circle
                  .class("wb-chart-focus-marker")
                  .attr("cx", String(readings[0]!.x))
                  .attr("cy", String(plotBottom))
                  .attr("r", "5")
                  .attr("visibility", "hidden")
                  .attr("pointer-events", "none")
                  .attr("aria-hidden", "true"),
              ),
          ]
        : []),
    );
  const frame = h.div
    .class("wb-chart-frame")
    .attr("data-wb-fluid", preferredWidth === undefined ? "" : undefined);
  const children: Child<Message>[] = [];
  if (names.length > 1) {
    children.push(
      h.ul
        .class("wb-chart-legend")
        .attr("aria-label", "Chart series")
        .children(
          names.map((name, index) =>
            h.li.attr("data-wb-chart-series", String(index)).children(name),
          ),
        ),
    );
  }
  const first = readings[0];
  if (first) {
    children.push(
      svg,
      h.input
        .class("wb-chart-inspector wb-visually-hidden")
        .attr("type", "range")
        .attr("min", "0")
        .attr("max", String(readings.length - 1))
        .attr("value", "0")
        .attr("aria-label", `Inspect ${title}`)
        .attr("aria-valuetext", readingText(first)),
      h.div
        .class("wb-chart-tooltip")
        .attr("role", "tooltip")
        .attr("hidden", ""),
    );
  } else {
    children.push(
      svg,
      h.p.class("wb-chart-empty").children("No data to display."),
    );
  }
  if (valid.length < rows.length)
    children.push(
      h.p
        .class("wb-chart-empty")
        .children(
          rows.length - valid.length === 1
            ? "One observation has an invalid timestamp and could not be plotted."
            : `${rows.length - valid.length} observations have invalid timestamps and could not be plotted.`,
        ),
    );
  if ((options.showDataTable ?? interactive) && first)
    children.push(
      h.details.class("wb-chart-values").children(
        h.summary.children("View chart data"),
        h.div.class("wb-table-scroll").children(
          h.table.children(
            h.caption.children(title),
            h.thead.children(
              h.tr.children(
                ["Observation", ...names].map((name) =>
                  h.th.attr("scope", "col").children(name),
                ),
              ),
            ),
            h.tbody.children(
              readings.map((row, index) => {
                const action = valid[index]!.action;
                return h.tr.children(
                  h.th
                    .attr("scope", "row")
                    .children(
                      action
                        ? control(h, action, readingText(row)).children(
                            row.label,
                          )
                        : row.label,
                    ),
                  ...row.cells.map((cell) => h.td.children(cell.text)),
                );
              }),
            ),
          ),
        ),
      ),
    );
  return (
    first
      ? frame.onMount(
          ChartHover({
            readings: readings.map(({ x, label, value }) => ({
              x,
              label,
              value,
            })),
          }),
        )
      : frame
  ).children(children);
}

type Datum = { readonly label: string; readonly value: number | null };
export const chart = <Message, Row extends Datum = Datum>(
  h: H<Message>,
  options: ChartOptions & {
    readonly data: ReadonlyArray<Row>;
    readonly action?: (row: Row) => ChartAction<Message> | undefined;
  },
) =>
  renderChart(
    h,
    options.data.map((row, position) => ({
      position,
      label: row.label,
      values: [row.value],
      action: options.action?.(row),
    })),
    ["Value"],
    options,
    false,
  );
