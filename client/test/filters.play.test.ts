import assert from "node:assert/strict";
import { test } from "node:test";
import { Router } from "effect/ui";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { Effect } from "effect";
import { playWorkbench, runPlay } from "./app-play";

const apply = HtmlLocator.role("button", { name: "Apply" });
const dates = HtmlLocator.role("button", { name: /^Pickup dates\b/ });
const typeDates = HtmlLocator.role("button", { name: "Type dates" });
const done = HtmlLocator.role("button", { name: "Done" });
const start = HtmlLocator.label("Pickup start date");
const end = HtmlLocator.label("Pickup end date");
const zip = HtmlLocator.label("Pickup ZIP code");
test("clearing both dates preserves the applied ZIP", () => {
  const url = "/trips?from=2016-01-10&to=2016-01-20&zip=10001";
  return runPlay(
    url,
    Effect.gen(function* () {
      const p = yield* playWorkbench();
      yield* p.click(dates);
      yield* p.click(HtmlLocator.role("button", { name: "Clear date range" }));
      yield* p.click(apply);
      assert.equal((yield* Router.Router).location().url, "/trips?zip=10001");
      yield* p.expect(zip).toHaveValue("10001");
    }),
  );
});
for (const [query, from, to] of [
  ["from=2016-01-10", "2016-01-10", ""],
  ["to=2016-02-20", "", "2016-02-20"],
] as const) {
  test(`direct link keeps an open date range (${query})`, () => {
    const url = "/trips?" + query;
    return runPlay(
      url,
      Effect.gen(function* () {
        const p = yield* playWorkbench();
        yield* p.click(dates);
        yield* p.click(typeDates);
        yield* p.expect(start).toHaveValue(from);
        yield* p.expect(end).toHaveValue(to);
        yield* p.click(done);
        yield* p.expect(apply).toBeDisabled(true);
      }),
    );
  });
}
for (const [from, to] of [
  ["2016-02-20", "2016-01-10"],
  ["2016-01-02", "2016-02-25"],
  ["2016-01-03", "2016-02-26"],
] as const) {
  test(`rejects invalid dates (${from} – ${to})`, () => {
    const url = "/trips?zip=10001";
    return runPlay(
      url,
      Effect.gen(function* () {
        const p = yield* playWorkbench();
        yield* p.click(dates);
        yield* p.click(typeDates);
        yield* p.type(start, from);
        yield* p.type(end, to);
        yield* p.click(done);
        yield* p.click(apply);
        yield* p
          .expect(
            Locator.inside(
              HtmlLocator.role("form", { name: "Filters" }),
              HtmlLocator.role("alert"),
            ),
          )
          .toExist();
        assert.equal((yield* Router.Router).location().url, url);
        yield* p.click(dates);
        yield* p.click(typeDates);
        yield* p.type(start, "2016-01-03");
        yield* p.type(end, "2016-02-25");
        yield* p.click(done);
        yield* p.click(apply);
        assert.equal(
          (yield* Router.Router).location().url,
          "/trips?from=2016-01-03&to=2016-02-25&zip=10001",
        );
        yield* p.expect(apply).toBeDisabled(true);
      }),
    );
  });
}

test("reset discards a draft even when the applied URL stays the same", () =>
  runPlay(
    "/trips",
    Effect.gen(function* () {
      const page = yield* playWorkbench();
      yield* page.type(zip, "10002");
      yield* page.expect(Locator.text("Unapplied changes")).toExist();
      yield* page.click(HtmlLocator.role("button", { name: "Reset" }));
      yield* page.expect(zip).toHaveValue("");
      yield* page.expect(Locator.text("Unapplied changes")).toBeAbsent();
      yield* page
        .expect(HtmlLocator.role("button", { name: "Save view" }))
        .toBeDisabled(false);
      assert.equal((yield* Router.Router).location().url, "/trips");
    }),
  ));

for (const [path, search] of [
  ["/", "from=2016-02-01&to=2016-01-01"],
  ["/trips", "from=2016-02-30"],
  ["/trips", "zip=10001&zip=10002"],
] as const) {
  test(`${path} rejects ${search} before requesting data`, () => {
    const requests: string[] = [];
    return runPlay(
      `${path}?${search}`,
      Effect.gen(function* () {
        const page = yield* playWorkbench();
        yield* page
          .expect(
            HtmlLocator.role("heading", { name: "Invalid Explore filters" }),
          )
          .toExist();
        yield* page
          .expect(HtmlLocator.role("alert"))
          .toHaveText(/dates and five-digit ZIP code/);
        yield* page
          .expect(HtmlLocator.role("link", { name: "Clear invalid filters" }))
          .toExist();
        assert.deepEqual(requests, []);
      }),
      (url) => {
        if (
          [
            "/api/overview",
            "/api/trips",
            "/api/saved-views",
            "/api/genie",
          ].includes(url.pathname)
        )
          requests.push(url.pathname);
        return undefined;
      },
    );
  });
}
