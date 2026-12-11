import { formatCompactNumber, formatReading } from "./format.js";

export type ChartOptions = {
  readonly title: string;
  readonly kind: "area" | "line" | "bar";
  readonly width?: number;
  readonly formatValue?: (value: number) => string;
  readonly formatTick?: (value: number) => string;
  readonly showDataTable?: boolean;
};

export type ChartRows = ReadonlyArray<{
  readonly label: string;
  readonly position: number;
  readonly values: ReadonlyArray<number | null>;
}>;

export const plotLeft = 56;
export const plotTop = 35;
export const plotBottom = 215;

export function layoutChart(
  rows: ChartRows,
  names: readonly string[],
  options: ChartOptions,
) {
  const width = options.width ?? 480;
  const plotWidth = width - plotLeft - 32;
  let low = 0;
  let high = 0;
  for (const row of rows) {
    for (const value of row.values) {
      if (value === null || !Number.isFinite(value)) continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  const target = (high - low || 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step =
    ([1, 2, 5, 10].find((factor) => factor * magnitude >= target) ?? 10) *
    magnitude;
  const min = Math.floor(low / step) * step;
  const max = high === low ? min + step : Math.ceil(high / step) * step;
  const ticks = Array.from(
    { length: Math.round((max - min) / step) + 1 },
    (_, index) => min + index * step,
  );
  const y = (value: number) =>
    plotBottom - ((value - min) / (max - min)) * (plotBottom - plotTop);

  const first = rows[0]?.position ?? 0;
  const span = (rows.at(-1)?.position ?? first) - first;
  let interval = span || 1;
  for (let index = 1; index < rows.length; index++) {
    const distance = rows[index]!.position - rows[index - 1]!.position;
    if (distance > 0) interval = Math.min(interval, distance);
  }
  // Reserve half a time slot at each end for a group of bars.
  const slot = (interval / (span + interval)) * plotWidth;
  const padding = options.kind === "bar" ? slot / 2 : 0;
  const groupWidth = Math.max(
    1,
    options.width === undefined ? Math.min(48, slot * 0.68) : slot - 5,
  );
  const formatValue = options.formatValue ?? formatReading;
  const readings = rows.map((row) => {
    const x =
      plotLeft +
      (span === 0
        ? plotWidth / 2
        : padding +
          ((row.position - first) / span) * (plotWidth - 2 * padding));
    const cells = row.values.map((value) =>
      value === null || !Number.isFinite(value)
        ? { y: null, text: "No data" }
        : { y: y(value), text: formatValue(value) },
    );
    return {
      x,
      position: row.position,
      label: row.label,
      cells,
      value: cells
        .map((cell, index) =>
          names.length > 1 ? `${names[index]}: ${cell.text}` : cell.text,
        )
        .join(", "),
    };
  });
  return {
    width,
    plotWidth,
    groupWidth,
    baseline: y(0),
    y,
    ticks,
    readings,
    formatTick:
      options.formatTick ?? (step < 1 ? formatReading : formatCompactNumber),
  };
}

export type ChartReading = ReturnType<typeof layoutChart>["readings"][number];

export function labelReadings(
  readings: readonly ChartReading[],
  wrap: boolean,
  temporal: boolean,
) {
  if (temporal && readings.length > 1) {
    const first = readings[0]!;
    const last = readings[readings.length - 1]!;
    const labels = [first];
    const spacing = Math.max(64, (last.x - first.x) / 5);
    for (const reading of readings.slice(1, -1)) {
      if (
        reading.x - labels.at(-1)!.x >= spacing &&
        last.x - reading.x >= spacing
      )
        labels.push(reading);
    }
    if (last.x - first.x >= spacing) labels.push(last);
    return labels;
  }
  const last = readings.length - 1;
  const stride = Math.max(1, Math.ceil(readings.length / 6));
  return wrap && readings.length > 6
    ? readings.filter(
        (_, i) =>
          i === 0 ||
          i === Math.round(last / 3) ||
          i === Math.round((2 * last) / 3) ||
          i === last,
      )
    : readings.filter((_, i) => i % stride === 0);
}
