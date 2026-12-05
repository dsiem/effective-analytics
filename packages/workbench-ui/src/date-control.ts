import { Subscription, UiSchema, type View, type Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, Input, Popover } from "effect/ui/kit";
import { DateTime, Option, Schema, Stream } from "effect";

const iso = DateTime.formatIsoDateUtc;
const calendarDay = (value: string) =>
  Option.filter(DateTime.make(value), (day) => iso(day) === value);
const IsoDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.makeFilter((value) => Option.isSome(calendarDay(value))),
);

export const CalendarRange = UiSchema.TaggedEnum({
  Unavailable: {},
  Unbounded: {},
  Bounded: { minDate: IsoDay, maxDate: IsoDay },
});
const Props = Schema.Struct({
  id: Schema.String,
  calendarLabel: Schema.String,
  value: Schema.String,
  bounds: CalendarRange,
  preferEnd: Schema.optionalKey(Schema.Boolean),
  autoFocus: Schema.optionalKey(Schema.Boolean),
  locale: Schema.optionalKey(Schema.String),
  monthLabel: Schema.optionalKey(Schema.String),
});
export type DateControlProps = typeof Props.Type;
const Event = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });
const Message = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Picked: { value: Schema.String },
  Opened: {},
  Closed: {},
  ChangedMonth: { month: Schema.DateTimeUtc },
});
const clampDay = (day: string, min: string, max: string) =>
  DateTime.makeUnsafe(day < min ? min : day > max ? max : day);

const startDay = (props: DateControlProps, today: DateTime.Utc) => {
  const { bounds } = props;
  const entered = calendarDay(props.value);
  switch (bounds._tag) {
    case "Unavailable":
      return null;
    case "Unbounded":
      return Option.getOrElse(entered, () => today);
    case "Bounded": {
      const { minDate, maxDate } = bounds;
      const day = Option.getOrElse(Option.map(entered, iso), () =>
        props.preferEnd ? maxDate : minDate,
      );
      return clampDay(day, minDate, maxDate);
    }
  }
};

type Element<M, Tag extends "button" | "div"> = ReturnType<
  Html.H<M>[Tag]["attr"]
>;
type Grid = Component.Headless.Parts<typeof Calendar>;
export type DateCalendar = Pick<
  Grid,
  "root" | "previous" | "next" | "weekday" | "weekdays"
> &
  Omit<Grid["months"][0], "day"> & {
    readonly monthInput: View.Part<"input", [], never>;
    readonly day: <M>(
      element: Element<M, "button">,
      date: DateTime.Utc,
    ) => Element<M, "button">;
  };

/** Controlled ISO text and calendar parts. Render popup on every pass so the
 * kit can finish closing the portal and return focus to the trigger. */
export const DateControl = Html.component({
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
    Opened: ($) => startDay($.props, DateTime.nowUnsafe()),
    Closed: () => null,
    ChangedMonth: (_, { month }) => month,
  },
  subscriptions: ({ model, props }) => [
    model !== null &&
      props.bounds._tag === "Unavailable" &&
      Subscription.make(
        "CloseUnavailableCalendar",
        Stream.succeed(Message.Closed()),
      ),
  ],
  parts: (p, month) => {
    const { id, value, bounds, autoFocus, calendarLabel } = p.props;
    const today = DateTime.nowUnsafe();
    const initial = startDay(p.props, today);
    const open = initial !== null && month !== null;
    const min = bounds._tag === "Bounded" ? bounds.minDate : undefined;
    const max = bounds._tag === "Bounded" ? bounds.maxDate : undefined;
    const shownMonth =
      month && min && max
        ? clampDay(iso(month), min, max)
        : (month ?? initial ?? today);
    const initialDay = initial && iso(initial);
    const first = min?.slice(0, 7);
    const last = max?.slice(0, 7);
    const monthInput = p.part("input", (b) =>
      b
        .attrs({
          type: "month",
          "aria-label": p.props.monthLabel ?? "Calendar month",
          min: first,
          max: last,
        })
        .value(iso(shownMonth).slice(0, 7))
        .on("change", ({ value }) => {
          if ((first && value < first) || (last && value > last))
            return undefined;
          return Option.match(calendarDay(value + "-01"), {
            onNone: () => undefined,
            onSome: (month) => Message.ChangedMonth({ month }),
          });
        }),
    );
    return p.child(Popover, {
      props: { open, align: "end", sideOffset: 8, modal: false },
      onEmit: {
        RequestedOpen: () => Message.Opened(),
        RequestedClose: () => Message.Closed(),
        Settled: () => undefined,
      },
      parts: (popover) => {
        const field = {
          label: p.part("label", (b) => b.attr("for", id)),
          input: p.part("input", (b) =>
            Input({ input: b }, { props: { value }, onUpdate: Message.Edited })
              .id(id)
              .attrs({
                type: "text",
                autofocus: autoFocus ? "" : undefined,
                placeholder: "YYYY-MM-DD",
                pattern: "[0-9]{4}-[0-9]{2}-[0-9]{2}",
                maxlength: "10",
                autocomplete: "off",
                spellcheck: "false",
              }),
          ),
          trigger: <M>(element: Element<M, "button">) =>
            popover.trigger({
              element: popover.finalFocus(
                element.attr("aria-label", calendarLabel),
              ),
              disabled: initial === null,
            }),
          clear: p.part("button", (b) =>
            b.attr("type", "button").on("click", Message.Picked({ value: "" })),
          ),
        };
        const withCalendar = (calendar: DateCalendar) => ({
          ...field,
          popup: <M, C extends View.Children<M>>(
            h: Html.H<M>,
            element: Element<M, "div">,
            render: (parts: DateCalendar) => C,
          ) =>
            popover
              .portal(h.div)
              ?.children(
                popover
                  .positioner(h.div)
                  .children(
                    popover
                      .popup(element.attr("aria-label", calendarLabel))
                      .children(render(calendar)),
                  ),
              ),
        });
        // A conditional p.child changes the owner of the entire view and
        // replaces the trigger before Popover can restore focus.
        return p.child(Calendar, {
          props: {
            value: Option.getOrNull(calendarDay(value)),
            month: shownMonth,
            today,
            min: min ? DateTime.makeUnsafe(min) : undefined,
            max: max ? DateTime.makeUnsafe(max) : undefined,
            locale: p.props.locale ?? "en-US",
          },
          onEmit: {
            Picked: ({ date }) => Message.Picked({ value: iso(date) }),
            RequestedMonth: ({ month }) => Message.ChangedMonth({ month }),
          },
          parts: ({
            root,
            previous,
            next,
            weekday,
            weekdays,
            months: [monthGrid],
          }) =>
            withCalendar({
              root,
              previous,
              next,
              weekday,
              weekdays,
              ...monthGrid,
              day: (element, date) =>
                monthGrid.day({
                  element:
                    initialDay === iso(date)
                      ? popover.initialFocus(element)
                      : element,
                  date,
                }),
              monthInput,
            }),
        });
      },
    });
  },
});
