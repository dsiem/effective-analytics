import { type Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, Popover } from "effect/ui/kit";
import { DateTime, Option, Schema } from "effect";
import { field } from "./field.js";
import { button } from "./frame/button.js";
import { icon } from "./frame/icons.js";
import type { H } from "./primitives.js";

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
  label: Schema.String,
  calendarLabel: Schema.String,
  value: Schema.String,
  bounds: CalendarRange,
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
  const { bounds } = props;
  const entered = calendarDay(props.value);
  switch (bounds._tag) {
    case "Unavailable":
      return null;
    case "Unbounded":
      return Option.getOrElse(entered, DateTime.nowUnsafe);
    case "Bounded": {
      const { minDate, maxDate } = bounds;
      const day = Option.getOrElse(Option.map(entered, iso), () =>
        props.preferEnd ? maxDate : minDate,
      );
      return DateTime.makeUnsafe(
        day < minDate ? minDate : day > maxDate ? maxDate : day,
      );
    }
  }
};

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
  return month.grid(h.table.class("grid gap-0.5 outline-none")).children(
    h.thead.children(
      h.tr.class("grid grid-cols-7 gap-0.5").children(
        calendar.weekdays.map((name, index) =>
          calendar
            .weekday({
              element: h.th.class(
                "py-1.5 text-center text-[0.6875rem] text-(--muted)",
              ),
              index,
            })
            .children(name.short),
        ),
      ),
    ),
    h.tbody.children(
      month.weeks.map((week) =>
        h.tr.class("grid grid-cols-7 gap-0.5").children(
          week.map((date) => {
            const button = h.button.class(
              "min-h-[2.125rem] w-full rounded-md text-[0.75rem] tabular-nums enabled:hover:bg-(--subtle)",
              "data-outside-month:text-(--muted) data-selected:bg-(--color-brand-600) data-selected:text-(--on-accent)",
              "data-selected:enabled:hover:bg-(--color-brand-700) data-focused:[outline:2px_solid_var(--color-accent)] data-focused:-outline-offset-2",
              "disabled:text-(--muted) disabled:opacity-30",
            );
            const element =
              initial && iso(initial) === iso(date)
                ? popover.initialFocus(button)
                : button;
            return month
              .cell({
                element: h.td.class("flex min-w-0 items-center justify-center"),
                date,
              })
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
  bounds: typeof CalendarRange.Type,
  initial: DateTime.Utc | null,
  popover: PopoverParts,
) {
  const month = calendar.months[0];
  const min =
      bounds._tag === "Bounded" ? bounds.minDate.slice(0, 7) : undefined,
    max = bounds._tag === "Bounded" ? bounds.maxDate.slice(0, 7) : undefined;
  const navigationButton = h.button.class(
    "inline-flex size-8 items-center justify-center rounded-md text-(--muted) enabled:hover:bg-(--subtle)",
  );
  const previous = calendar
    .previous(navigationButton)
    .children(icon(h, "chevron-left"));
  const next = calendar
    .next(navigationButton)
    .children(icon(h, "chevron-right"));
  const monthInput = h.input
    .class(
      "inline-flex items-center justify-center gap-1.5 rounded-md p-1.5 text-[0.8125rem] font-semibold tabular-nums hover:bg-(--subtle)",
    )
    .attrs({ type: "month", "aria-label": "Calendar month", min, max })
    .value(iso(month.month).slice(0, 7))
    .on("change", ({ value }) => {
      if ((min && value < min) || (max && value > max)) return undefined;
      return Option.match(calendarDay(value + "-01"), {
        onNone: () => undefined,
        onSome: (day) => Message.ChangedMonth({ month: day }),
      });
    });
  return calendar
    .root(h.div.class("grid min-w-0 gap-3 select-none"))
    .children(
      month.heading(h.h3.class("sr-only")).children(month.title),
      h.div
        .class("flex items-center justify-between gap-1.5")
        .children(previous, monthInput, next),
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
    const trigger = h.button
      .class(
        "flex size-full items-center justify-center rounded-r-lg border-l border-(--border) text-(--muted)",
        "enabled:hover:bg-(--subtle) enabled:hover:text-(--foreground)",
      )
      .attr("aria-label", props.calendarLabel)
      .attr("type", "button");
    const bounds = props.bounds;
    const picker =
      bounds._tag === "Unavailable"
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
              h.div.class("h-full [&>div]:h-full").children(
                popover
                  .trigger({ element: trigger })
                  .children(icon(h, "calendar-days")),
                month &&
                  popover.portal(h.div)?.children(
                    popover.positioner(h.div).children(
                      popover
                        .popup(
                          h.div
                            .class(
                              "max-h-[min(calc(100dvh-1.5rem),var(--available-height,100dvh))] w-[min(19rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-(--border) bg-(--surface) p-3 text-(--foreground) shadow-[0_12px_40px_rgb(16_24_40_/_0.16)]",
                            )
                            .attr("aria-label", props.calendarLabel),
                        )
                        .children(
                          Calendar(h, {
                            props: {
                              value: Option.getOrNull(calendarDay(props.value)),
                              month,
                              today: DateTime.nowUnsafe(),
                              min:
                                bounds._tag === "Bounded"
                                  ? DateTime.makeUnsafe(bounds.minDate)
                                  : undefined,
                              max:
                                bounds._tag === "Bounded"
                                  ? DateTime.makeUnsafe(bounds.maxDate)
                                  : undefined,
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
                              className: "mt-2 w-full",
                            }),
                        ),
                    ),
                  ),
              ),
          });
    return field(h, {
      id: props.id,
      label: props.label,
      value: props.value,
      onInput: (value) => Message.Edited({ value }),
      control: (input) =>
        h.div.class("relative min-w-0").children(
          input.class("pr-11 tabular-nums").attrs({
            autofocus: props.autoFocus ? "" : undefined,
            placeholder: "YYYY-MM-DD",
            pattern: "[0-9]{4}-[0-9]{2}-[0-9]{2}",
            maxlength: "10",
            autocomplete: "off",
            spellcheck: "false",
          }),
          h.div.class("absolute inset-y-0 right-0 w-10").children(picker),
        ),
    });
  },
});

export function dateField<M>(
  h: H<M>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly calendarLabel: string;
    readonly value: string;
    readonly bounds: typeof CalendarRange.Type;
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
