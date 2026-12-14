import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import type { H, Metric, Series } from "@effective-analytics/workbench-ui";
import { icon } from "@effective-analytics/ui-controls";
import { formatCompactNumber, money, formatInteger } from "../../lib/format";
import type { Model } from "./model";

export const tripMetrics = <Message>(
  h: H<Message>,
): ReadonlyArray<Metric<Overview["summary"], Message>> => [
  {
    label: "Total trips",
    value: (row) => formatInteger(row.trips),
    detail: "Recorded taxi trips",
    icon: icon(h, "car-taxi-front"),
  },
  {
    label: "Total fare revenue",
    value: (row) => money(row.revenue),
    detail: "USD · excludes tips & tolls",
    icon: icon(h, "circle-dollar-sign"),
  },
  {
    label: "Average fare",
    value: (row) => money(row.avg_fare, 2),
    detail: "Per recorded trip",
    icon: icon(h, "activity"),
  },
  {
    label: "Average distance",
    value: (row) => `${row.avg_distance.toFixed(2)} mi`,
    detail: (row) => `${row.avg_duration.toFixed(1)} min average duration`,
    icon: icon(h, "route"),
  },
];

const dayLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const compactCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

const formats = (series: Model["series"]) => ({
  formatValue:
    series === "revenue" ? (value: number) => money(value, 2) : formatInteger,
  formatTick:
    series === "revenue"
      ? (value: number) => compactCurrency.format(value)
      : formatCompactNumber,
});

export function dailySeries(
  series: Model["series"],
): Series<Overview["daily"][number]> {
  return {
    kind: "area",
    time: (row) => Date.parse(row.day),
    maxGapMs: 24 * 60 * 60 * 1000,
    title:
      series === "trips"
        ? "Trips by pickup date"
        : "Fare revenue by pickup date",
    label: (row) => {
      const timestamp = Date.parse(row.day);
      return Number.isFinite(timestamp) ? dayLabel.format(timestamp) : row.day;
    },
    value: (row) => row[series],
    ...formats(series),
  };
}

export function hourlySeries(
  series: Model["series"],
): Series<Overview["hourly"][number]> {
  return {
    ...formats(series),
    kind: "bar",
    title:
      series === "trips"
        ? "Trips by pickup hour"
        : "Fare revenue by pickup hour",
    label: (row) => `${row.hour % 12 || 12} ${row.hour < 12 ? "am" : "pm"}`,
    value: (row) => row[series],
    width: 400,
  };
}
