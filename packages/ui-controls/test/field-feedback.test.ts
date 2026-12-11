import { test } from "node:test";
import { Effect, Layer, Schema } from "effect";
import { BrowserHost, Html } from "effect/ui/html";
import {
  HtmlLocator,
  HtmlPlay,
  TestGlobalEvents,
} from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { CalendarRange, dateField, field, selectField } from "../src/index.js";

test("field help stays associated when a validation error is cleared", () =>
  Effect.gen(function* () {
    const Form = Html.component({
      name: "FieldFeedbackForm",
      model: Schema.Boolean,
      message: Schema.Boolean,
    }).make({
      init: () => true,
      update: (_, invalid) => invalid,
      view: (h, invalid) => {
        const feedback = {
          help: "Guidance",
          error: invalid ? "Correction" : undefined,
        };
        return h.form.children(
          field(h, {
            ...feedback,
            id: "number",
            label: "Number",
            value: "",
            onInput: () => false,
          }),
          selectField(h, "Region", "all", { all: "All" }, () => false, {
            ...feedback,
            id: "region",
          }),
          dateField(h, {
            ...feedback,
            id: "day",
            label: "Day",
            calendarLabel: "Choose day",
            value: "",
            bounds: CalendarRange.Unbounded(),
            onInput: () => false,
          }),
          h.button
            .attr("type", "button")
            .on("click", false)
            .children("Clear errors"),
        );
      },
    });
    const page = yield* HtmlPlay.make(Form, {});
    const fields = [
      [HtmlLocator.label("Number"), "number"],
      [HtmlLocator.role("combobox", { name: "Region" }), "region"],
      [HtmlLocator.label("Day"), "day"],
    ] as const;
    for (const [control, id] of fields) {
      yield* page.expect(control).toHaveAttributes({
        "aria-invalid": "true",
        "aria-describedby": id + "-help " + id + "-error",
      });
      yield* page
        .expect(Locator.attr("id", id + "-error"))
        .toHaveText("Correction");
    }
    yield* page.click(HtmlLocator.role("button", { name: "Clear errors" }));
    for (const [control, id] of fields) {
      yield* page.expect(control).toHaveAttributes({
        "aria-invalid": false,
        "aria-describedby": id + "-help",
      });
      yield* page.expect(Locator.attr("id", id + "-error")).toBeAbsent();
      yield* page
        .expect(Locator.attr("id", id + "-help"))
        .toHaveText("Guidance");
    }
  }).pipe(
    Effect.scoped,
    Effect.provide([
      TestHost.layer(),
      TestGlobalEvents.layer,
      Layer.succeed(Html.Host, BrowserHost.htmlHost),
    ]),
    Effect.runPromise,
  ));
