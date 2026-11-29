import { test } from "node:test";
import { HtmlLocator } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect } from "effect";
import { playWorkbench, runPlay } from "./app-play";
const save = HtmlLocator.role("button", { name: "Save view" });
const zip = HtmlLocator.label("Pickup ZIP code");
test("restoring the applied ZIP by typing makes the view saveable again", () => {
  const url = "/trips?zip=10001";
  return runPlay(
    url,
    Effect.gen(function* () {
      const p = yield* playWorkbench();
      yield* p.type(zip, "10002");
      yield* p.expect(Locator.text("Unapplied changes")).toExist();
      yield* p.expect(save).toBeDisabled(true);
      yield* p.type(zip, "10001");
      yield* p.expect(Locator.text("Unapplied changes")).toBeAbsent();
      yield* p.expect(save).toBeDisabled(false);
    }),
  );
});
for (const [query, dates] of [
  ["", "All dates"],
  ["?from=2016-01-10", "From Jan 10, 2016"],
  ["?to=2016-01-20", "Through Jan 20, 2016"],
] as const) {
  test(`saved-view editor summarizes its scope (${dates})`, () => {
    const url = "/trips" + query;
    return runPlay(
      url,
      Effect.gen(function* () {
        const p = yield* playWorkbench();
        yield* p.click(save);
        const editor = HtmlLocator.role("dialog", {
          name: "What would you call this view?",
        });
        yield* p.expect(Locator.inside(editor, Locator.text(dates))).toExist();
        yield* p
          .expect(Locator.inside(editor, Locator.text("All pickup areas")))
          .toExist();
      }),
    );
  });
}
