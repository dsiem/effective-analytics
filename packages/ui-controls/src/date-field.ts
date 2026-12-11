import { DateTime } from "effect";
import {
  DateControl,
  type DateControlProps,
  type DateCalendar,
} from "./date-control.js";
import { icon } from "./icons.js";
import { fieldError } from "./field.js";
import type { H } from "./view.js";

export function dateCalendar<M>(h: H<M>, calendar: DateCalendar) {
  return calendar
    .root(h.div.class("wb-calendar"))
    .children(
      calendar
        .heading(h.h3.class("wb-visually-hidden"))
        .children(calendar.title),
      h.div
        .class("wb-calendar-nav")
        .children(
          calendar.previous(h.button).children(icon(h, "chevron-left")),
          calendar.monthInput(h.input),
          calendar.next(h.button).children(icon(h, "chevron-right")),
        ),
      calendar
        .grid(h.table.class("wb-calendar-grid"))
        .children(
          h.thead.children(
            h.tr.children(
              calendar.weekdays.map((name, index) =>
                calendar.weekday({ element: h.th, index }).children(name.short),
              ),
            ),
          ),
          h.tbody.children(
            calendar.weeks.map((week) =>
              h.tr.children(
                week.map((date) =>
                  calendar
                    .cell({ element: h.td, date })
                    .children(
                      calendar
                        .day(h.button, date)
                        .children(String(DateTime.getPartUtc(date, "day"))),
                    ),
                ),
              ),
            ),
          ),
        ),
    );
}

export function dateField<M>(
  h: H<M>,
  options: DateControlProps & {
    readonly label: string;
    readonly error?: string | undefined;
    readonly onInput: (value: string) => M;
  },
) {
  const { onInput, label, error, ...props } = options;
  const feedback = fieldError(h, props.id, error);
  return DateControl(h, {
    key: props.id,
    props,
    onEmit: { Changed: ({ value }) => onInput(value) },
    view: ({ label: fieldLabel, input, trigger, popup, clear }) =>
      h.div.class("wb-field").children(
        fieldLabel(h.label.class("wb-field-label")).children(label),
        h.div
          .class("wb-date-control")
          .children(
            input(h.input.class("wb-input").attrs(feedback.attributes)),
            trigger(h.button.class("wb-date-trigger")).children(
              icon(h, "calendar-days"),
            ),
          ),
        feedback.message,
        popup(h, h.div.class("wb-date-popup"), (calendar) => [
          dateCalendar(h, calendar),
          props.value &&
            h.div
              .class("wb-date-actions")
              .children(
                clear(
                  h.button.class(
                    "wb-btn wb-btn-small wb-btn-ghost wb-date-clear",
                  ),
                ).children("Clear date"),
              ),
        ]),
      ),
  });
}
