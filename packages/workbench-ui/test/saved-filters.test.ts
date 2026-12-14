import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { Html } from "effect/ui/html";
import { HtmlPlay, HtmlLocator } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import * as SavedFilters from "../src/saved-filters.js";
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

test("saved filter attribution shows a fallback email only once", () => {
  const email = "sam@example.org";
  const savedFilter = { ...row("Stock"), is_owner: true };
  for (const name of [" ", ` ${email} `]) {
    assert.equal(
      SavedFilters.attribution({ ...savedFilter, author: { name, email } }),
      `Shared · Created by ${email} (you)`,
    );
  }
  assert.equal(
    SavedFilters.attribution({
      ...savedFilter,
      author: { name: "Sam", email },
    }),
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

test("saved filter workflows sharing an owner keep preparation and writes on the same backend", async () => {
  const mutations: string[] = [];
  const writes = <const Name extends string>(name: Name) =>
    SavedFilters.makeWrites({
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
            row: { ...row("Shared filter"), is_owner: true },
          }),
        ).commands?.[0];
        assert.ok(pin?._tag === "Effect");
        yield* pin.effect;
      }
    }).pipe(Effect.provide(services)),
  );
  assert.deepEqual(mutations, ["Stations", "Equipment"]);
});
test("independent saved filter panels load their own list for identical search arguments", () => {
  const stations = SavedFilters.makePanel({
    ...fixture,
    name: "Stations",
    list: () =>
      Effect.succeed({ rows: [row("Station filter")], nextCursor: null }),
  });
  const equipment = SavedFilters.makePanel({
    ...fixture,
    name: "Equipment",
    list: () =>
      Effect.succeed({ rows: [row("Equipment filter")], nextCursor: null }),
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
      .expect(HtmlLocator.role("link", { name: "Station filter" }))
      .toExist();
    yield* play
      .expect(HtmlLocator.role("link", { name: "Equipment filter" }))
      .toExist();
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise);
});
test("replacing a debounced search does not interrupt another mounted instance", async () => {
  const queries: string[] = [];
  const Panel = SavedFilters.makePanel({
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
      const search = HtmlLocator.label("Search saved filters");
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
test("non-owners cannot start writes against the original filter", () => {
  const writes = SavedFilters.makeWrites({
    ...fixture,
    name: "Stations",
    error: Schema.String,
    newDraft: { input: Schema.Null, filters: () => fixture.newFilters },
  });
  const shared = { row: row("Shared filter") };
  const model = writes.init();
  for (const message of [
    writes.Message.Edit(shared),
    writes.Message.Pin(shared),
    writes.Message.Delete(shared),
  ]) {
    assert.deepEqual(writes.update(model, message), { model });
  }
});

test("readers can apply a shared filter and save an independent private copy", () => {
  const original = { ...row("Shared filter"), pinned: true };
  type Save = SavedFilters.Operations<typeof filters.Type>["save"];
  const saved: Parameters<Save>[0][] = [];
  const Panel = SavedFilters.makePanel({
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
    const title = HtmlLocator.label("Filter name");
    yield* play.expect(title).toHaveValue("Copy of Shared filter");
    assert.equal(saved.length, 0);
    yield* play.type(title, "My filter");
    yield* play.click("Save filters");
    yield* play.expect(Locator.text("Filters saved.")).toExist();
    assert.equal(saved.length, 1);
    assert.ok(saved[0]);
    assert.notEqual(saved[0].id, original.id);
    assert.deepEqual(saved[0], {
      id: saved[0].id,
      title: "My filter",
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
  const Panel = SavedFilters.makePanel({
    name: "Stations",
    ...fixture,
    list: () =>
      Effect.succeed({
        rows: [{ ...row("Current filter"), is_owner: true }],
        nextCursor: null,
      }),
    save: ({ id, title, version, visibility }) =>
      Effect.suspend(() => {
        attempts.push({ id, title, version, visibility });
        return version === null
          ? Effect.succeed({ ...row(title), id, version: 1 })
          : Effect.fail("Filter changed");
      }),
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Panel, {});
      yield* play.click("Edit Current filter");
      const title = HtmlLocator.label("Filter name");
      yield* play.type(title, " Revised filter ");
      yield* play.click("Save filters");
      yield* play.expect(title).toHaveValue(" Revised filter ");
      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Filter changed");
      yield* play.click("Keep draft as a new filter");
      yield* play.click("Save filters");
      yield* play.expect(Locator.text("Filters saved.")).toExist();
      assert.deepEqual(attempts[0], {
        id: row("").id,
        title: "Revised filter",
        visibility: "shared",
        version: 7,
      });
      assert.equal(attempts[1]?.version, null);
      assert.equal(attempts[1]?.visibility, "private");
      assert.notEqual(attempts[1]?.id, attempts[0]?.id);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
