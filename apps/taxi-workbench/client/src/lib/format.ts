import { Option, Schema } from "effect";
import { Day } from "@effective-analytics/taxi-contracts/schema";
import { formatInteger } from "@effective-analytics/workbench-ui";
export { formatInteger };
export { formatCompactNumber } from "@effective-analytics/workbench-ui";

export const formatTripCount = (count: number) =>
  count === 1 ? "1 trip" : `${formatInteger(count)} trips`;

export const money = (value: number, digits = 0) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: digits,
  }).format(value);
export const calendarDay = Schema.decodeUnknownOption(Day);

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const formatDay = (value: string | undefined) =>
  Option.match(calendarDay(value), {
    onNone: () => "",
    onSome: (date) => dateFormatter.format(new Date(date)),
  });

export const dateLabel = (filters: {
  readonly from?: string;
  readonly to?: string;
}) => {
  const from = formatDay(filters.from);
  const to = formatDay(filters.to);
  return from
    ? to
      ? `${from} – ${to}`
      : `From ${from}`
    : to
      ? `Through ${to}`
      : "All dates";
};

export const compactDateLabel = (filters: {
  readonly from?: string;
  readonly to?: string;
}) =>
  filters.from && filters.to
    ? dateFormatter.formatRange(new Date(filters.from), new Date(filters.to))
    : dateLabel(filters);
