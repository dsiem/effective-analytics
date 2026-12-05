import { CalendarRange, isCalendarDay } from "./calendar-day.js";
import { dateField } from "./date-field.js";
import type { H } from "./primitives.js";
import type { TableField } from "./table-controls.js";

export function tableDates<M>(
  h: H<M>,
  id: string,
  field: TableField,
  values: readonly string[],
  change: (values: string[]) => M,
) {
  // Loaded dates give the calendar a useful starting month. A warehouse
  // query can find dates outside the preview, so only the other endpoint
  // constrains which day the user can pick.
  let first = "",
    last = "";
  for (const raw of field.values) {
    if (!raw) continue;
    const day = raw.slice(0, 10);
    if (!first || day < first) first = day;
    if (day > last) last = day;
  }
  return values.map((value, i) => {
    const other = values[1 - i];
    const paired = isCalendarDay(other) ? other : undefined;
    const initialDate = paired ?? (i ? last : first);
    const label = values.length === 1 ? "Date" : i ? "Through" : "From";
    return dateField(h, {
      id: h.id(id, i),
      label,
      calendarLabel:
        "Choose " +
        field.label +
        (values.length === 1 ? " date" : i ? " end date" : " start date"),
      value,
      ...(isCalendarDay(initialDate) ? { initialDate } : {}),
      bounds: paired
        ? CalendarRange.Bounded({
            minDate: i ? paired : "0001-01-01",
            maxDate: i ? "9999-12-31" : paired,
          })
        : CalendarRange.Unbounded(),
      onInput: (next) => change(values.with(i, next)),
    });
  });
}
