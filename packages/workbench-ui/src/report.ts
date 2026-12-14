import { renderChart, type ChartAction } from "./chart.js";
import type { ChartOptions } from "./chart-data.js";
import { metric, type Child, type H } from "./primitives.js";
import type { MetricComparison } from "./metric-change.js";

export type Metric<
  Summary,
  Message = never,
  Value extends string | MetricComparison = string,
> = {
  readonly label: string;
  readonly value: (summary: Summary) => Value;
  readonly detail: string | ((summary: Summary) => string);
  readonly icon?: Child<Message>;
};

export function metricGrid<Message, Summary>(
  h: H<Message>,
  summary: Summary,
  metrics: ReadonlyArray<Metric<Summary, Message, string | MetricComparison>>,
) {
  return h.div.class("wb-metrics").children(
    metrics.map((spec) =>
      metric(h, {
        label: spec.label,
        value: spec.value(summary),
        detail:
          typeof spec.detail === "string" ? spec.detail : spec.detail(summary),
        ...(spec.icon ? { icon: spec.icon } : {}),
      }),
    ),
  );
}

type SeriesOptions<Row, Message> = ChartOptions & {
  readonly label: (row: Row) => string;
  readonly action?: (row: Row) => ChartAction<Message> | undefined;
} & (
    | { readonly time?: undefined; readonly maxGapMs?: never }
    | { readonly time: (row: Row) => number; readonly maxGapMs?: number }
  );

export type Series<
  Row,
  Value extends number | null = number,
  Message = never,
> = SeriesOptions<Row, Message> & {
  readonly value: (row: Row) => Value;
};

type Measure<Row> = {
  readonly name: string;
  readonly value: (row: Row) => number | null;
};

export type ComparisonSeries<Row, Message = never> = SeriesOptions<
  Row,
  Message
> & {
  readonly series: readonly [Measure<Row>, Measure<Row>];
};

export function seriesChart<Message, Row>(
  h: H<Message>,
  rows: ReadonlyArray<Row>,
  options: Series<Row, number | null, Message> | ComparisonSeries<Row, Message>,
) {
  const measures =
    "series" in options
      ? options.series
      : [{ name: "Value", value: options.value }];
  return renderChart(
    h,
    rows.map((row, index) => ({
      label: options.label(row),
      action: options.action?.(row),
      position: options.time ? options.time(row) : index,
      values: measures.map((measure) => measure.value(row)),
    })),
    measures.map((measure) => measure.name),
    options,
    options.time !== undefined,
    options.maxGapMs,
  );
}
