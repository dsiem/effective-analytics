import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { Html } from "effect/ui/html";
import { HtmlPlay, HtmlLocator } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import * as SavedViews from "../src/saved-views.js";
const filters = Schema.Struct({ station: Schema.String });
const row = (title: string) => ({
  id: "00000000-0000-4000-8000-000000000001",
  title,
  body: "Original notes",
  filters: { station: "Ridge" },
  version: 7,
  pinned: false,
  visibility: "shared" as const,
  author: null,
  is_owner: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

test("saved view attribution shows a fallback email only once", () => {
  const email = "sam@example.org";
  const view = { ...row("Stock"), is_owner: true };
  for (const name of [" ", ` ${email} `]) {
    assert.equal(
      SavedViews.attribution({ ...view, author: { name, email } }),
      `Shared · Created by ${email} (you)`,
    );
  }
  assert.equal(
    SavedViews.attribution({ ...view, author: { name: "Sam", email } }),
    `Shared · Created by Sam (you) (${email})`,
  );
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

test("saved view workflows sharing an owner keep preparation and writes on the same backend", async () => {
  const mutations: string[] = [];
  const writes = <const Name extends string>(name: Name) =>
    SavedViews.makeWrites({
      ...fixture,
      name,
      error: Schema.String,
      newDraft: {
        input: Schema.Null,
        filters: () => Effect.succeed({ station: name }),
      },
      pin: () =>
        Effect.sync(() => {
          mutations.push(name);
        }),
    });
  const stations = writes("Stations"),
    equipment = writes("Equipment");
  const services = Layer.merge(stations.layer, equipment.layer);
  await Effect.runPromise(
    Effect.gen(function* () {
      for (const [workflow, name] of [
        [stations, "Stations"],
        [equipment, "Equipment"],
      ] as const) {
        const prepare = workflow.update(
          workflow.init(),
          workflow.Message.New({ input: null }),
        ).commands?.[0];
        assert.ok(prepare?._tag === "Effect");
        const prepared = yield* prepare.effect;
        assert.equal(prepared._tag, "DraftPrepared");
        assert.equal(prepared.draft.filters.station, name);
        assert.equal(prepared.draft.visibility, "private");
        const pin = workflow.update(
          workflow.init(),
          workflow.Message.Pin({
            row: { ...row("Shared finding"), is_owner: true },
          }),
        ).commands?.[0];
        assert.ok(pin?._tag === "Effect");
        yield* pin.effect;
      }
    }).pipe(Effect.provide(services)),
  );
  assert.deepEqual(mutations, ["Stations", "Equipment"]);
});
test("independent saved view panels load their own list for identical search arguments", () => {
  const stations = SavedViews.makePanel({
    ...fixture,
    name: "Stations",
    list: () =>
      Effect.succeed({ rows: [row("Station finding")], nextCursor: null }),
  });
  const equipment = SavedViews.makePanel({
    ...fixture,
    name: "Equipment",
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
  const Panel = SavedViews.makePanel({
    name: "Stations",
    ...fixture,
    list: ({ q }) =>
      Effect.sync(() => {
        queries.push(q ?? "initial");
        return { rows: q ? [row(q)] : [], nextCursor: null };
      }),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* HtmlPlay.make(Panel, {}),
        second = yield* HtmlPlay.make(Panel, {});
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
      Effect.provide(
        TestHost.layer().pipe(Layer.provideMerge(TestClock.layer())),
      ),
    ),
  );
});
test("non-owners cannot start writes against the original finding", () => {
  const writes = SavedViews.makeWrites({
    ...fixture,
    name: "Stations",
    error: Schema.String,
    newDraft: { input: Schema.Null, filters: () => fixture.newFilters },
  });
  const shared = { row: row("Shared finding") };
  const model = writes.init();
  for (const message of [
    writes.Message.Edit(shared),
    writes.Message.Pin(shared),
    writes.Message.Delete(shared),
  ]) {
    assert.deepEqual(writes.update(model, message), { model });
  }
});

test("readers can open a shared finding and save an independent private copy", () => {
  const original = { ...row("Shared finding"), pinned: true };
  type Save = SavedViews.Operations<typeof filters.Type>["save"];
  const saved: Parameters<Save>[0][] = [];
  const Panel = SavedViews.makePanel({
    ...fixture,
    name: "Stations",
    newFilters: Effect.succeed({ station: "Elsewhere" }),
    list: () => Effect.succeed({ rows: [original], nextCursor: null }),
    save: (draft) =>
      Effect.sync(() => {
        saved.push(draft);
        return { ...row(draft.title), ...draft, version: 1, is_owner: true };
      }),
  });
  return Effect.gen(function* () {
    const play = yield* HtmlPlay.make(Panel, {});
    yield* play
      .expect(HtmlLocator.role("link", { name: original.title }))
      .toExist();
    for (const name of ["Edit", "Unpin", "Delete"]) {
      yield* play
        .expect(
          HtmlLocator.role("button", { name: name + " " + original.title }),
        )
        .toBeAbsent();
    }
    yield* play.click("Save a copy");
    const title = HtmlLocator.label("Title");
    yield* play.expect(title).toHaveValue("Copy of Shared finding");
    assert.equal(saved.length, 0);
    yield* play.type(title, "My finding");
    yield* play.click("Save finding");
    yield* play.expect(Locator.text("Finding saved.")).toExist();
    assert.equal(saved.length, 1);
    assert.ok(saved[0]);
    assert.notEqual(saved[0].id, original.id);
    assert.deepEqual(saved[0], {
      id: saved[0].id,
      title: "My finding",
      body: original.body,
      filters: original.filters,
      version: null,
      visibility: "private",
    });
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});

test("a conflict preserves the draft and saving a copy starts a new version history", async () => {
  const attempts: {
    id: string;
    title: string;
    version: number | null;
    visibility: string;
  }[] = [];
  const Panel = SavedViews.makePanel({
    name: "Stations",
    ...fixture,
    list: () =>
      Effect.succeed({
        rows: [{ ...row("Current finding"), is_owner: true }],
        nextCursor: null,
      }),
    save: ({ id, title, version, visibility }) =>
      Effect.suspend(() => {
        attempts.push({ id, title, version, visibility });
        return version === null
          ? Effect.succeed({ ...row(title), id, version: 1 })
          : Effect.fail("Finding changed");
      }),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Panel, {});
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
        visibility: "shared",
        version: 7,
      });
      assert.equal(attempts[1]?.version, null);
      assert.equal(attempts[1]?.visibility, "private");
      assert.notEqual(attempts[1]?.id, attempts[0]?.id);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
