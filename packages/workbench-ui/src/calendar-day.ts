import { DateTime, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";

export const isoDay = DateTime.formatIsoDateUtc;

export const calendarDay = (value: string) =>
  Option.filter(DateTime.make(value), (day) => isoDay(day) === value);

export const IsoDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((value) => Option.isSome(calendarDay(value))),
);

export const isCalendarDay = Schema.is(IsoDay);

export const CalendarRange = UiSchema.TaggedEnum({
  Unavailable: {},
  Unbounded: {},
  Bounded: { minDate: IsoDay, maxDate: IsoDay },
});

export function calendarMonth(value: string, first?: string, last?: string) {
  return (first && value < first) || (last && value > last)
    ? Option.none()
    : calendarDay(value + "-01");
}
