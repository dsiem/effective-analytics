import {
  CalendarRange,
  isCalendarDay,
  dateField,
  dateRangeField,
  type H,
} from "@effective-analytics/ui-controls";
import type { TableField } from "./table-controls.js";

export function tableDates<M>(
  h: H<M>,
  id: string,
  field: TableField,
  values: readonly string[],
  change: (values: string[]) => M,
) {
  if (!values.length) return [];
  let firstLoadedDay = "";
  for (const raw of field.values) {
    const day = raw?.slice(0, 10);
    if (day && (!firstLoadedDay || day < firstLoadedDay) && isCalendarDay(day))
      firstLoadedDay = day;
  }
  const calendar = {
    id: h.id(id),
    bounds: CalendarRange.Unbounded(),
    ...(firstLoadedDay ? { initialDate: firstLoadedDay } : {}),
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
