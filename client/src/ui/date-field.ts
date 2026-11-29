import { type Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Calendar, Popover } from "@effect/ui-kit";
import { DateTime, Option, Schema } from "effect";
import { calendarDay } from "../lib/format";
import { icon } from "./icons";
import { button, type H } from "./primitives";

const Bounds = Schema.Struct({
  minDate: Schema.String,
  maxDate: Schema.String,
});
const Props = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  calendarLabel: Schema.String,
  value: Schema.String,
  bounds: Schema.Option(Bounds),
  preferEnd: Schema.Boolean,
  autoFocus: Schema.Boolean,
});
const Event = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });
const Message = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Picked: { value: Schema.String },
  Opened: {},
  Closed: {},
  ChangedMonth: { month: Schema.DateTimeUtc },
});
const startDay = (props: typeof Props.Type) => {
  if (Option.isNone(props.bounds)) return null;
  const { minDate, maxDate } = props.bounds.value;
  const value = Option.getOrElse(calendarDay(props.value), () =>
    props.preferEnd ? maxDate : minDate,
  );
  return DateTime.makeUnsafe(
    value < minDate ? minDate : value > maxDate ? maxDate : value,
  );
};
const iso = (date: DateTime.Utc) => DateTime.formatIsoDateUtc(date);

type CalendarParts = Component.Headless.Parts<typeof Calendar>;
type PopoverParts = Component.Headless.Parts<typeof Popover>;
type Builder = H<typeof Message.Type>;
function dayGrid(
  h: Builder,
  calendar: CalendarParts,
  initial: DateTime.Utc | null,
  popover: PopoverParts,
) {
  const month = calendar.months[0];
  return month.grid(h.table.class("calendar-grid")).children(
    h.thead.children(
      h.tr
        .class("calendar-week")
        .children(
          calendar.weekdays.map((name, index) =>
            calendar
              .weekday({ element: h.th.class("calendar-weekday"), index })
              .children(name.short),
          ),
        ),
    ),
    h.tbody.children(
      month.weeks.map((week) =>
        h.tr.class("calendar-week").children(
          week.map((date) => {
            const button = h.button.class("calendar-day");
            const element =
              initial && iso(initial) === iso(date)
                ? popover.initialFocus(button)
                : button;
            return month
              .cell({ element: h.td.class("calendar-cell"), date })
              .children(
                month
                  .day({ element, date })
                  .children(String(DateTime.getPartUtc(date, "day"))),
              );
          }),
        ),
      ),
    ),
  );
}

function calendarBody(
  h: Builder,
  calendar: CalendarParts,
  bounds: typeof Bounds.Type,
  initial: DateTime.Utc | null,
  popover: PopoverParts,
) {
  const month = calendar.months[0];
  const min = bounds.minDate.slice(0, 7),
    max = bounds.maxDate.slice(0, 7);
  const previous = calendar
    .previous(h.button.class("calendar-nav"))
    .children(icon(h, "chevron-left"));
  const next = calendar
    .next(h.button.class("calendar-nav"))
    .children(icon(h, "chevron-right"));
  const monthInput = h.input
    .class("calendar-heading")
    .attrs({ type: "month", "aria-label": "Calendar month", min, max })
    .value(iso(month.month).slice(0, 7))
    .on("change", ({ value }) => {
      if (value < min || value > max) return undefined;
      return Option.match(calendarDay(value + "-01"), {
        onNone: () => undefined,
        onSome: (day) =>
          Message.ChangedMonth({ month: DateTime.makeUnsafe(day) }),
      });
    });
  return calendar
    .root(h.div.class("calendar"))
    .children(
      month.heading(h.h3.class("sr-only")).children(month.title),
      h.div.class("calendar-header").children(previous, monthInput, next),
      dayGrid(h, calendar, initial, popover),
    );
}

const DateControl = Html.component({
  name: "DateControl",
  restore: false,
  props: Props,
  model: Schema.NullOr(Schema.DateTimeUtc),
  message: Message,
  events: Event,
}).make({
  init: () => null,
  update: {
    Edited: ($, { value }) => $.emit(Event.Changed({ value })),
    Picked: ($, { value }) => $.set(null).emit(Event.Changed({ value })),
    Opened: ($) => startDay($.props),
    Closed: () => null,
    ChangedMonth: (_, { month }) => month,
  },
  view: (h, month) => {
    const props = h.props;
    const input = h.input
      .id(props.id)
      .class("input date-input")
      .attrs({
        autofocus: props.autoFocus ? "" : undefined,
        type: "text",
        placeholder: "YYYY-MM-DD",
        pattern: "[0-9]{4}-[0-9]{2}-[0-9]{2}",
        maxlength: "10",
        autocomplete: "off",
        spellcheck: "false",
      })
      .value(props.value)
      .on("input", ({ value }) => Message.Edited({ value }));
    const trigger = h.button
      .class("date-trigger")
      .attr("aria-label", props.calendarLabel)
      .attr("type", "button");
    const bounds = Option.getOrNull(props.bounds);
    return h.div.class("field").children(
      h.label.attr("for", props.id).class("field-label").children(props.label),
      h.div.class("date-control").children(
        input,
        h.div.class("date-picker-anchor").children(
          !bounds
            ? trigger.disabled(true).children(icon(h, "calendar-days"))
            : Popover(h, {
                props: {
                  open: month !== null,
                  align: "end",
                  sideOffset: 8,
                  modal: false,
                },
                onEmit: {
                  RequestedOpen: () => Message.Opened(),
                  RequestedClose: () => Message.Closed(),
                  Settled: () => undefined,
                },
                view: (popover) =>
                  h.div.class("date-picker").children(
                    popover
                      .trigger({ element: trigger })
                      .children(icon(h, "calendar-days")),
                    month &&
                      popover
                        .portal(
                          h.dialog.attr("aria-label", props.calendarLabel),
                        )
                        ?.children(
                          popover.positioner(h.div).children(
                            popover.popup(h.div.class("date-panel")).children(
                              Calendar(h, {
                                props: {
                                  value: Option.match(
                                    calendarDay(props.value),
                                    {
                                      onNone: () => null,
                                      onSome: (value) =>
                                        DateTime.makeUnsafe(value),
                                    },
                                  ),
                                  month,
                                  today: DateTime.nowUnsafe(),
                                  min: DateTime.makeUnsafe(bounds.minDate),
                                  max: DateTime.makeUnsafe(bounds.maxDate),
                                  locale: "en-US",
                                },
                                onEmit: {
                                  Picked: ({ date }) =>
                                    Message.Picked({ value: iso(date) }),
                                  RequestedMonth: ({ month }) =>
                                    Message.ChangedMonth({ month }),
                                },
                                view: (calendar) =>
                                  calendarBody(
                                    h,
                                    calendar,
                                    bounds,
                                    startDay(props),
                                    popover,
                                  ),
                              }),
                              props.value &&
                                button(h, {
                                  label: "Clear date",
                                  size: "small",
                                  variant: "ghost",
                                  onClick: Message.Picked({ value: "" }),
                                  className: "calendar-clear",
                                }),
                            ),
                          ),
                        ),
                  ),
              }),
        ),
      ),
    );
  },
});

export function dateField<M>(
  h: H<M>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly calendarLabel: string;
    readonly value: string;
    readonly bounds: Option.Option<typeof Bounds.Type>;
    readonly onInput: (value: string) => M;
    readonly autoFocus?: boolean;
    readonly preferEnd?: boolean;
  },
) {
  const { onInput, preferEnd = false, autoFocus = false, ...props } = options;
  return DateControl(h, {
    key: props.id,
    props: { ...props, preferEnd, autoFocus },
    onEmit: { Changed: ({ value }) => onInput(value) },
  });
}
