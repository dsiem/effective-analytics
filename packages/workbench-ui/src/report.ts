import { chart } from "./chart.js";
import { recordGrid } from "./record-grid.js";
import { metric, type Child, type H } from "./primitives.js";

export type Metric<Summary, Message = never> = {
  readonly label: string;
  readonly value: (summary: Summary) => string;
  readonly detail: string | ((summary: Summary) => string);
  readonly icon?: Child<Message>;
};

export function metricGrid<Message, Summary>(
  h: H<Message>,
  summary: Summary,
  metrics: ReadonlyArray<Metric<Summary, Message>>,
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

export type Series<Row> = Omit<Parameters<typeof chart>[1], "data"> & {
  readonly label: (row: Row) => string;
  readonly value: (row: Row) => number;
};

export function seriesChart<Message, Row>(
  h: H<Message>,
  rows: ReadonlyArray<Row>,
  { label, value, ...options }: Series<Row>,
) {
  return chart(h, {
    ...options,
    data: rows.map((row) => ({ label: label(row), value: value(row) })),
  });
}

export type TableColumn<Row, Message = never> = {
  readonly header: Child<Message>;
  readonly cell: (row: Row) => Child<Message>;
};

export type RecordTable<Row, Message = never> = {
  readonly caption: string;
  readonly key: (row: Row) => string;
  readonly columns: ReadonlyArray<TableColumn<Row, Message>>;
};

export function recordTable<Message, Row>(
  h: H<Message>,
  rows: ReadonlyArray<Row>,
  spec: RecordTable<Row, Message>,
) {
  return recordGrid(h, rows, {
    caption: spec.caption,
    headers: spec.columns.map(({ header }) => header),
    key: spec.key,
    cells: (row) => spec.columns.map(({ cell }) => cell(row)),
  });
}
