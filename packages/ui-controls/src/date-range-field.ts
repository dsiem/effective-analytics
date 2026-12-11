import { DateTime, Option, Schema, Stream } from "effect";
import { Component, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Popover, RangeCalendar } from "effect/ui/kit";
import {
  CalendarRange,
  IsoDay,
  calendarDay,
  calendarMonth,
  isoDay,
} from "./calendar-day.js";
import { dateCalendar } from "./date-field.js";
import { field } from "./field.js";
import { fieldFeedback, type FieldFeedback } from "./field-feedback.js";
import { icon } from "./icons.js";
import type { H } from "./view.js";

const startInput = Html.ref("DateRangeStartInput", "input");
const initialDay = Html.ref("DateRangeInitialDay", "button");

const RangeValue = Schema.Struct({ from: Schema.String, to: Schema.String });
export type DateRangeValue = typeof RangeValue.Type;
export type DateRangeUpdate =
  | { readonly from: string; readonly to?: string }
  | { readonly from?: string; readonly to: string };

const EndpointErrors = Schema.Struct({
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export interface DateRangeFieldOptions<M> extends FieldFeedback {
  readonly id: string;
  readonly label: string;
  readonly fromLabel?: string;
  readonly emptyLabel?: string;
  /** Starting day for an empty range. Does not constrain selection. */
  readonly initialDate?: string;
  readonly toLabel?: string;
  readonly value: DateRangeValue;
  readonly bounds: typeof CalendarRange.Type;
  readonly locale?: string;
  readonly errors?: typeof EndpointErrors.Type | undefined;
  readonly onInput: (update: DateRangeUpdate) => M;
}

const Props = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  help: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  errors: Schema.optional(EndpointErrors),
  fromLabel: Schema.String,
  emptyLabel: Schema.String,
  initialDate: Schema.optionalKey(IsoDay),
  toLabel: Schema.String,
  value: RangeValue,
  bounds: CalendarRange,
  locale: Schema.String,
});
type Props = typeof Props.Type;
const Model = UiSchema.TaggedEnum({
  Closed: {},
  Calendar: { month: Schema.DateTimeUtc },
  Typing: {},
});
const rangeEvents = {
  Edited: { field: Schema.Literals(["from", "to"]), value: Schema.String },
  Picked: RangeValue.fields,
};
const Events = UiSchema.TaggedEnum(rangeEvents);
const Message = UiSchema.TaggedEnum({
  ...rangeEvents,
  Opened: {},
  Closed: {},
  TypeDates: {},
  ShowCalendar: {},
  ChangedMonth: { month: Schema.DateTimeUtc },
});
type Message = typeof Message.Type;

function rangeLabel({ value, locale, emptyLabel }: Props) {
  const { from, to } = value;
  const start = Option.getOrNull(calendarDay(from));
  const end = Option.getOrNull(calendarDay(to));
  if ((from && !start) || (to && !end) || (start && end && from > to))
    return "Check dates";
  if (!start && !end) return emptyLabel;
  const formatter = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  if (start && end) return formatter.formatRange(new Date(from), new Date(to));
  return start
    ? `From ${formatter.format(new Date(from))}`
    : `Through ${formatter.format(new Date(to))}`;
}

function calendarAvailable(bounds: Props["bounds"]) {
  return (
    bounds._tag === "Unbounded" ||
    (bounds._tag === "Bounded" && bounds.minDate <= bounds.maxDate)
  );
}

function calendarSelection({ value, bounds, initialDate }: Props) {
  if (!calendarAvailable(bounds)) return null;
  const minDate = bounds._tag === "Bounded" ? bounds.minDate : undefined;
  const maxDate = bounds._tag === "Bounded" ? bounds.maxDate : undefined;
  const min = minDate ? DateTime.makeUnsafe(minDate) : undefined;
  const max = maxDate ? DateTime.makeUnsafe(maxDate) : undefined;
  const parse = (input: string) =>
    (minDate && input < minDate) || (maxDate && input > maxDate)
      ? null
      : Option.getOrNull(calendarDay(input));
  const start = parse(value.from);
  const end = parse(value.to);
  const today = DateTime.nowUnsafe();
  return {
    key: minDate && maxDate ? minDate + "/" + maxDate : "unbounded",
    min,
    max,
    minDate,
    maxDate,
    firstMonth: minDate?.slice(0, 7),
    lastMonth: maxDate?.slice(0, 7),
    today,
    initial:
      start ?? end ?? (initialDate ? parse(initialDate) : null) ?? min ?? today,
    value: start && end && value.from <= value.to ? { start, end } : null,
  };
}

function rangeCalendar(
  h: H<Message> & { readonly props: Props },
  popover: Component.Headless.Parts<typeof Popover>,
  dates: NonNullable<ReturnType<typeof calendarSelection>>,
  month: DateTime.Utc,
) {
  const { min, max, minDate, maxDate, firstMonth, lastMonth, today } = dates;
  const shownMonth =
    min && minDate && isoDay(month) < minDate
      ? min
      : max && maxDate && isoDay(month) > maxDate
        ? max
        : month;
  return RangeCalendar(h, {
    key: dates.key,
    props: {
      value: dates.value,
      month: shownMonth,
      today,
      min,
      max,
      locale: h.props.locale,
    },
    onEmit: {
      Picked: ({ start, end }) =>
        Message.Picked({ from: isoDay(start), to: isoDay(end) }),
      RequestedMonth: Message.ChangedMonth,
    },
    view: ({ months: [grid], ...calendar }) =>
      dateCalendar(h, {
        ...calendar,
        ...grid,
        day: (element, date) =>
          grid.day({
            element:
              isoDay(date) === isoDay(dates.initial)
                ? popover.initialFocus(element.ref(initialDay.at(h.props.id)))
                : element,
            date,
          }),
        monthInput: (element) =>
          element
            .attr("type", "month")
            .attr("aria-label", "Calendar month")
            .attr("min", firstMonth)
            .attr("max", lastMonth)
            .value(isoDay(shownMonth).slice(0, 7))
            .on("change", ({ value }: { value: string }) =>
              Option.match(calendarMonth(value, firstMonth, lastMonth), {
                onNone: () => undefined,
                onSome: (month) => Message.ChangedMonth({ month }),
              }),
            ),
      }),
  });
}

const DateRangeField = Html.component({
  name: "DateRangeField",
  restore: false,
  props: Props,
  model: Model,
  message: Message,
  events: Events,
}).make({
  init: () => Model.Closed(),
  update: {
    Edited: ($, { field, value }) => $.emit(Events.Edited({ field, value })),
    Opened: ($) => {
      const dates = calendarSelection($.props);
      return dates ? Model.Calendar({ month: dates.initial }) : Model.Typing();
    },
    Closed: () => Model.Closed(),
    TypeDates: ($) =>
      $.set(Model.Typing()).run(
        HtmlCommand.focus(startInput.at($.props.id), () => Component.noop),
      ),
    ShowCalendar: ($) => {
      const dates = calendarSelection($.props);
      return dates
        ? $.set(Model.Calendar({ month: dates.initial })).run(
            HtmlCommand.focus(initialDay.at($.props.id), () => Component.noop),
          )
        : $.model;
    },
    ChangedMonth: ($, { month }) =>
      $.model._tag === "Calendar" ? Model.Calendar({ month }) : $.model,
    Picked: ($, { from, to }) =>
      $.set(Model.Closed()).emit(Events.Picked({ from, to })),
  },
  subscriptions: ({ model, props }) => [
    model._tag === "Calendar" &&
      !calendarAvailable(props.bounds) &&
      Subscription.make(
        "TypeUnavailableDates",
        Stream.succeed(Message.TypeDates()),
      ),
  ],
  view: (h, model) => {
    const { id, label, value, fromLabel, toLabel, help, error, errors } =
      h.props;
    const feedback = fieldFeedback(h, id, {
      help,
      error: [
        ...new Set([error, errors?.from, errors?.to].filter(Boolean)),
      ].join(" "),
    });
    const dates = calendarSelection(h.props);
    const month = model._tag === "Calendar" && dates ? model.month : null;
    const open = model._tag !== "Closed";
    return Popover(h, {
      props: { open, align: "start", sideOffset: 8, modal: false },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        Settled: () => undefined,
      },
      view: (popover) =>
        h.div.class("wb-contents").children(
          h.div.class("wb-field wb-date-range-field").children(
            h.span
              .class("wb-field-label")
              .id(id + "-label")
              .children(label),
            h.div.class("wb-date-control").children(
              popover
                .trigger({
                  element: popover.finalFocus(
                    h.button
                      .id(id)
                      .class("wb-input wb-date-range-trigger")
                      .attrs(feedback.attrs)
                      .attr("aria-labelledby", id + "-label " + id + "-value"),
                  ),
                })
                .children(
                  h.span
                    .class("wb-date-range-value")
                    .id(id + "-value")
                    .children(rangeLabel(h.props)),
                  h.span
                    .class("wb-date-trigger")
                    .children(icon(h, "calendar-days")),
                ),
            ),
            ...feedback.content,
          ),
          popover.portal(h.div)?.children(
            popover.positioner(h.div).children(
              popover
                .popup(
                  h.div
                    .class("wb-date-popup wb-date-range-popup")
                    .attr("aria-label", label),
                )
                .children(
                  open &&
                    dates &&
                    month &&
                    rangeCalendar(h, popover, dates, month),
                  open &&
                    !month &&
                    h.div.class("wb-date-range-inputs").children(
                      (
                        [
                          ["from", fromLabel],
                          ["to", toLabel],
                        ] as const
                      ).map(([name, fieldLabel]) =>
                        field(h, {
                          id: id + "-" + name,
                          label: fieldLabel,
                          help,
                          error: errors?.[name] || error,
                          value: value[name],
                          placeholder: "YYYY-MM-DD",
                          onInput: (value) =>
                            Message.Edited({ field: name, value }),
                          control: (input) => {
                            const typed = input.attrs({
                              maxlength: "10",
                              autocomplete: "off",
                              spellcheck: "false",
                            });
                            return name === "from"
                              ? popover.initialFocus(
                                  typed.ref(startInput.at(id)),
                                )
                              : typed;
                          },
                        }),
                      ),
                    ),
                  open &&
                    h.div.class("wb-date-actions").children(
                      dates &&
                        h.button
                          .class("wb-btn wb-btn-small wb-btn-ghost")
                          .attr("type", "button")
                          .on(
                            "click",
                            month
                              ? Message.TypeDates()
                              : Message.ShowCalendar(),
                          )
                          .children(month ? "Type dates" : "Show calendar"),
                      month
                        ? (value.from || value.to) &&
                            h.button
                              .class(
                                "wb-btn wb-btn-small wb-btn-ghost wb-date-clear",
                              )
                              .attr("type", "button")
                              .on("click", Message.Picked({ from: "", to: "" }))
                              .children("Clear date range")
                        : popover
                            .close(
                              h.button.class(
                                "wb-btn wb-btn-small wb-btn-primary",
                              ),
                            )
                            .children("Done"),
                    ),
                ),
            ),
          ),
        ),
    });
  },
});

export function dateRangeField<M>(h: H<M>, options: DateRangeFieldOptions<M>) {
  const {
    id,
    label,
    help,
    error,
    errors,
    fromLabel = "Start date",
    emptyLabel = "All dates",
    initialDate,
    toLabel = "End date",
    value,
    bounds,
    locale = "en-US",
    onInput,
  } = options;
  return DateRangeField(h, {
    key: id,
    props: {
      id,
      label,
      help,
      error,
      errors,
      fromLabel,
      toLabel,
      value,
      bounds,
      locale,
      emptyLabel,
      ...(initialDate ? { initialDate } : {}),
    },
    onEmit: {
      Edited: ({ field, value }) =>
        onInput(field === "from" ? { from: value } : { to: value }),
      Picked: ({ from, to }) => onInput({ from, to }),
    },
  });
}
