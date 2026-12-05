import { CalendarRange, isCalendarDay } from "./calendar-day.js";
import { dateField } from "./date-field.js";
import { dateRangeField } from "./date-range-field.js";
import type { H } from "./primitives.js";
import type { TableField } from "./table-controls.js";

export function tableDates<M>(
  h: H<M>,
  id: string,
  field: TableField,
  values: readonly string[],
  change: (values: string[]) => M,
) {
  if (!values.length) return [];
  // The preview suggests an opening month. Matching trips may lie outside it.
  let first = "";
  for (const raw of field.values) {
    const day = raw?.slice(0, 10);
    if (day && (!first || day < first) && isCalendarDay(day)) first = day;
  }
  const calendar = {
    id: h.id(id),
    bounds: CalendarRange.Unbounded(),
    ...(first ? { initialDate: first } : {}),
  };
  const [from = "", to] = values;
  if (to !== undefined) {
    return [
      h.div.class("wb-field").children(
        dateRangeField(h, {
          ...calendar,
          label: "Date range",
          emptyLabel: "Choose dates",
          value: { from, to },
          onInput: (next) => change([next.from ?? from, next.to ?? to]),
        }),
      ),
    ];
  }
  return [
    dateField(h, {
      ...calendar,
      label: "Date",
      calendarLabel: "Choose " + field.label + " date",
      value: from,
      onInput: (next) => change([next]),
    }),
  ];
}
