import { test } from "node:test";
import { Effect, Layer, Schema } from "effect";
import { BrowserHost, Html } from "effect/ui/html";
import {
  HtmlLocator,
  HtmlPlay,
  TestGlobalEvents,
} from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { CalendarRange, DateControl, dateField } from "../src/filters.js";

const props = {
  id: "date",
  calendarLabel: "Choose date",
  preferEnd: true,
  bounds: CalendarRange.Bounded({
    minDate: "2024-01-10",
    maxDate: "2024-02-28",
  }),
};

const host = Effect.provide([
  TestHost.layer(),
  TestGlobalEvents.layer,
  Layer.succeed(Html.Host, {
    ...BrowserHost.htmlHost,
    focus: () => {},
  }),
]);

for (const custom of [false, true]) {
  const Form = Html.component({
    name: "Form",
    model: Schema.String,
    message: Schema.String,
  }).make({
    init: () => "",
    update: (_, value) => value,
    view: (h, value) =>
      custom
        ? DateControl(h, {
            props: { ...props, value },
            onEmit: { Changed: ({ value }) => value },
            view: ({ label, input, trigger, popup, clear }) =>
              h.section.children(
                label(h.label).children("Date"),
                input(h.input),
                trigger(h.button).children("Show"),
                popup(h, h.div, (calendar) => [
                  calendar.root(h.div).children(
                    calendar.heading(h.h2).children(calendar.title),
                    calendar.monthInput(h.input),
                    calendar.weeks
                      .flat()
                      .map((day) =>
                        calendar.day(h.button, day).children("Pick"),
                      ),
                    clear(h.button).children("Clear date"),
                  ),
                ]),
              ),
          })
        : dateField(h, { ...props, value, label: "Date", onInput: (v) => v }),
  });
  test(
    (custom ? "custom" : "default") +
      " date field keeps raw edits, bounds selection and clears",
    () =>
      Effect.gen(function* () {
        const page = yield* HtmlPlay.make(Form, {});
        const button = (name: string | RegExp) =>
          HtmlLocator.role("button", { name });
        const input = HtmlLocator.label("Date");
        const month = HtmlLocator.label("Calendar month");
        yield* page.type(input, "2024-");
        yield* page.expect(input).toHaveValue("2024-");
        yield* page.click(button("Choose date"));
        yield* page.expect(month).toHaveValue("2024-02");
        yield* page.expect(button(/February 29, 2024/)).toBeDisabled(true);
        yield* page.fire(month, "change", { value: "2024-03" });
        yield* page.expectIgnored();
        yield* page.expect(month).toHaveValue("2024-02");
        yield* page.fire(month, "change", { value: "2024-01" });
        yield* page.expect(button(/January 9, 2024/)).toBeDisabled(true);
        yield* page.click(button(/January 10, 2024/));
        yield* page.expect(month).toBeAbsent();
        yield* page.expect(input).toHaveValue("2024-01-10");
        yield* page.click(button("Choose date"));
        yield* page.expect(month).toHaveValue("2024-01");
        yield* page.click(button("Clear date"));
        yield* page.expect(input).toHaveValue("");
        yield* page.expect(month).toBeAbsent();
      }).pipe(Effect.scoped, host, Effect.runPromise),
  );
}

test("changing the allowed range moves the calendar and losing availability closes it", () =>
  Effect.gen(function* () {
    const april = CalendarRange.Bounded({
      minDate: "2024-04-01",
      maxDate: "2024-04-30",
    });
    const Form = Html.component({
      name: "ChangingBounds",
      model: CalendarRange,
      message: CalendarRange,
    }).make({
      init: () => props.bounds,
      update: (_, bounds) => bounds,
      view: (h, bounds) =>
        h.div.children(
          h.button.on("click", april).children("April"),
          h.button.on("click", CalendarRange.Unavailable()).children("Disable"),
          dateField(h, {
            ...props,
            bounds,
            label: "Date",
            value: "",
            onInput: () => bounds,
          }),
        ),
    });
    const page = yield* HtmlPlay.make(Form, {});
    const button = (name: string) => HtmlLocator.role("button", { name });
    const month = HtmlLocator.label("Calendar month");
    yield* page.click(button("Choose date"));
    yield* page.expect(month).toHaveValue("2024-02");
    yield* page.fire(button("April"), "click", {});
    yield* page.expect(month).toHaveValue("2024-04");
    yield* page.fire(button("Disable"), "click", {});
    yield* page.expect(button("Choose date")).toBeDisabled(true);
    yield* page.fire(button("April"), "click", {});
    yield* page.expect(month).toBeAbsent();
  }).pipe(Effect.scoped, host, Effect.runPromise));
