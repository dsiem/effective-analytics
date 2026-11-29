import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { Html } from "@effect/ui/html";
import { HtmlPlay, HtmlLocator } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { makeFindingsFeature } from "../src/findings.js";
const filters = Schema.Struct({ station: Schema.String });
const row = (title: string) => ({
  id: "00000000-0000-4000-8000-000000000001",
  title,
  body: "Original notes",
  filters: { station: "Ridge" },
  version: 7,
  pinned: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});
const fixture = {
  filters,
  newFilters: Effect.succeed({ station: "Ridge" }),
  save: () => Effect.die("unexpected"),
  pin: () => Effect.die("unexpected"),
  remove: () => Effect.die("unexpected"),
  describe: (scope: typeof filters.Type) => scope.station,
  href: () => "/stock",
};
test("independent findings panels load their own list for identical search arguments", () => {
  const stations = makeFindingsFeature({
    ...fixture,
    name: "StationList",
    list: () =>
      Effect.succeed({ rows: [row("Station finding")], nextCursor: null }),
  });
  const equipment = makeFindingsFeature({
    ...fixture,
    name: "EquipmentList",
    list: () =>
      Effect.succeed({ rows: [row("Equipment finding")], nextCursor: null }),
  });
  const Report = Html.component({
    name: "TwoLists",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => h.main.children(stations(h, {}), equipment(h, {})),
  });
  return Effect.gen(function* () {
    const play = yield* HtmlPlay.make(Report, {});
    yield* play
      .expect(HtmlLocator.role("link", { name: "Station finding" }))
      .toExist();
    yield* play
      .expect(HtmlLocator.role("link", { name: "Equipment finding" }))
      .toExist();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});
test("replacing a debounced search does not interrupt another mounted instance", async () => {
  const queries: string[] = [];
  const Findings = makeFindingsFeature({
    name: "StationFindings",
    ...fixture,
    list: ({ q }) =>
      Effect.sync(() => {
        queries.push(q ?? "initial");
        return { rows: q ? [row(q)] : [], nextCursor: null };
      }),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* HtmlPlay.make(Findings, {}),
        second = yield* HtmlPlay.make(Findings, {});
      const search = HtmlLocator.label("Search findings");
      yield* first.type(search, "old");
      yield* second.type(search, "other");
      yield* TestClock.adjust("100 millis");
      yield* first.type(search, "latest");
      yield* TestClock.adjust("80 millis");
      yield* second
        .expect(HtmlLocator.role("link", { name: "other" }))
        .toExist();
      yield* TestClock.adjust("100 millis");
      yield* first
        .expect(HtmlLocator.role("link", { name: "latest" }))
        .toExist();
      assert.deepEqual(queries, ["initial", "initial", "other", "latest"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestHost.layer()),
      Effect.provide(TestClock.layer()),
    ),
  );
});
test("a conflict preserves the draft and saving a copy starts a new version history", async () => {
  const attempts: { id: string; title: string; version: number | null }[] = [];
  const Findings = makeFindingsFeature({
    name: "StationFindings",
    ...fixture,
    list: () =>
      Effect.succeed({ rows: [row("Current finding")], nextCursor: null }),
    save: ({ id, title, version }) =>
      Effect.suspend(() => {
        attempts.push({ id, title, version });
        return version === null
          ? Effect.succeed({ ...row(title), id, version: 1 })
          : Effect.fail("Finding changed");
      }),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Findings, {});
      yield* play.click("Edit Current finding");
      const title = HtmlLocator.label("Title");
      yield* play.type(title, " Revised finding ");
      yield* play.click("Save finding");
      yield* play.expect(title).toHaveValue(" Revised finding ");
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Finding changed");
      yield* play.click("Keep draft as a new finding");
      yield* play.click("Save finding");
      yield* play.expect(Locator.text("Finding saved.")).toExist();
      assert.deepEqual(attempts[0], {
        id: row("").id,
        title: "Revised finding",
        version: 7,
      });
      assert.equal(attempts[1]?.version, null);
      assert.notEqual(attempts[1]?.id, attempts[0]?.id);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
