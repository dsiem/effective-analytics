import assert from "node:assert/strict";
import test from "node:test";

import { Effect, Option, Result } from "effect";
import { Story } from "effect/ui/testing";
import { Component } from "effect/ui";
import { SetTheme } from "@effective-analytics/workbench-ui/frame-theme";
import { Workbench } from "../src/app/component";
import { AppRoute } from "../src/app/route";
import { Message as AppMessage } from "../src/app/message";
import {
  FocusSavedFilter,
  LoadSavedFilterShortcuts,
  RememberRecentSavedFilter,
} from "../src/features/saved-filters/commands";
import { AsyncResult } from "effect/reactivity";
import type { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import {
  savedFilterWrite,
  Message as M,
} from "../src/features/saved-filters/messages";
import { init as initBrowser } from "../src/features/saved-filters/browser-model";
import { init, type Model } from "../src/features/saved-filters/model";
import {
  rememberRecent,
  searchId,
  visibleSavedFilters,
} from "../src/features/saved-filters/picker";
import { search, writes } from "../src/features/saved-filters/workflow";

const row = (index: number): SavedFilter => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  title: `Filter ${index}`,
  body: "Finding",
  filters: { zip: "10001" },
  version: 1,
  pinned: false,
  visibility: "shared",
  author: null,
  is_owner: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});
const openedBrowser = () => ({ ...initBrowser(), pickerOpen: true });
const workbenchStory = (savedFilters?: Model) =>
  Effect.gen(function* () {
    const story = yield* Story.make(Workbench, {
      route: AppRoute.Trips({ search: { sort: "newest" } }),
      sidebar: true,
      mobile: false,
      themePreference: "System",
    });
    if (savedFilters) story.given({ ...story.model, savedFilters });
    else story.resolve(SetTheme, Component.noop);
    story
      .loaded("metadata", {
        from: "2016-01-03",
        to: "2016-02-25",
        trips: 21932,
      })
      .loaded("viewer", { name: "Tester", email: null });
    return story;
  });
const action = (action: typeof M.Type) =>
  AppMessage.SavedFilterAction({ action });

test("closing and reopening cannot accept a previous session's shortcut hydration", () =>
  Effect.gen(function* () {
    const story = yield* workbenchStory();
    story.send(action(M.SetPickerOpen({ open: true })));
    const version = story.model.savedFilters.browser.shortcutVersion;
    const first = LoadSavedFilterShortcuts.make({
      version,
      fallback: [],
      removedId: null,
    });
    story
      .expectExact(first)
      .keepPending(first)
      .send(action(M.SavedFilterSearchChanged({ value: "first" })))
      .send(action(M.SetPickerOpen({ open: false })))
      .send(action(M.SetPickerOpen({ open: true })));
    const current = LoadSavedFilterShortcuts.make({
      version: story.model.savedFilters.browser.shortcutVersion,
      fallback: [],
      removedId: null,
    });
    story.expectExact(first, current).resolve(
      first,
      M.LoadedSavedFilterShortcuts({
        version,
        result: Result.succeed({ rows: [row(1)], recents: [row(1)] }),
        recentIds: [row(1).id],
      }),
    );
    assert.deepEqual(
      visibleSavedFilters(story.model.savedFilters.browser, []),
      [],
    );
    assert.deepEqual(story.model.savedFilters.browser.recentIds, []);
    story.resolve(
      current,
      M.LoadedSavedFilterShortcuts({
        version: story.model.savedFilters.browser.shortcutVersion,
        result: Result.fail("Unavailable"),
        recentIds: [],
      }),
    );
  }).pipe(Effect.scoped, Effect.runPromise));

test("applying a filter promotes only its ID and invalidates pending recent hydration", () =>
  Effect.gen(function* () {
    const story = yield* workbenchStory({
      ...init(),
      browser: { ...initBrowser(), recentIds: [row(1).id] },
    });
    story.send(action(M.SetPickerOpen({ open: true })));
    const version = story.model.savedFilters.browser.shortcutVersion;
    const load = LoadSavedFilterShortcuts.make({
      version,
      fallback: [row(1).id],
      removedId: null,
    });
    story
      .keepPending(load)
      .send(action(M.ApplySavedFilter({ savedFilter: row(2) })));
    const remember = RememberRecentSavedFilter.make({
      id: row(2).id,
      fallback: [row(1).id],
    });
    story.expectExact(load, remember);
    assert.deepEqual(story.model.savedFilters.browser.recentIds, [
      row(2).id,
      row(1).id,
    ]);
    assert.deepEqual(
      story.model.savedFilters.selection,
      Option.some({
        id: row(2).id,
        title: row(2).title,
        filters: row(2).filters,
      }),
    );
    story
      .resolve(
        load,
        M.LoadedSavedFilterShortcuts({
          version,
          result: Result.succeed({ rows: [row(1)], recents: [row(1)] }),
          recentIds: [row(1).id],
        }),
      )
      .resolve(remember, Component.noop);
    assert.deepEqual(story.model.savedFilters.browser.recentIds, [
      row(2).id,
      row(1).id,
    ]);
    assert.deepEqual(rememberRecent(["1", "2", "3", "4", "5"], "3"), [
      "3",
      "1",
      "2",
      "4",
      "5",
    ]);
  }).pipe(Effect.scoped, Effect.runPromise));

test("shortcuts are bounded, deduplicate pinned recents, and stay unavailable until fresh hydration succeeds", () => {
  const pins = Array.from({ length: 6 }, (_, index) => ({
    ...row(index),
    pinned: true,
  }));
  const data = { rows: pins, recents: [{ ...row(0), pinned: true }, row(30)] };
  const model = {
    ...openedBrowser(),
    recentIds: [row(0).id, row(30).id],
    shortcuts: AsyncResult.success(data),
  };
  assert.deepEqual(
    visibleSavedFilters(model, []).map((entry) => entry.id),
    [...pins.slice(0, 5).map((entry) => entry.id), row(30).id],
  );
  assert.deepEqual(
    visibleSavedFilters(
      {
        ...model,
        shortcuts: AsyncResult.success(data, { waiting: true }),
      },
      [],
    ),
    [],
  );
  assert.deepEqual(
    visibleSavedFilters(
      {
        ...model,
        shortcuts: AsyncResult.fail("Unavailable", {
          previousSuccess: Option.some(AsyncResult.success(data)),
        }),
      },
      [],
    ),
    [],
  );
});

test("refreshing an open list after deletion invalidates its cached pages and reloads shortcuts", () =>
  Effect.gen(function* () {
    const deleted = { ...row(1), is_owner: true };
    const story = yield* workbenchStory({
      ...init(),
      browser: {
        ...initBrowser(),
        pickerOpen: true,
        pickerMode: "Browse",
        recentIds: [deleted.id],
      },
      writes: {
        generation: 1,
        panel: { _tag: "Delete", row: deleted, busy: true, error: null },
      },
    });
    story.send(
      action(
        savedFilterWrite(
          writes.Message.Deleted({ generation: 1, id: deleted.id }),
        ),
      ),
    );
    const load = LoadSavedFilterShortcuts.make({
      version: story.model.savedFilters.browser.shortcutVersion,
      fallback: [],
      removedId: deleted.id,
    });
    const refresh = search.refresh.make();
    const focus = FocusSavedFilter.make({ id: searchId });
    story
      .expectExact(load, refresh, focus)
      .resolve(
        load,
        M.LoadedSavedFilterShortcuts({
          version: story.model.savedFilters.browser.shortcutVersion,
          result: Result.fail("Unavailable"),
          recentIds: [],
        }),
      )
      .resolve(refresh, Component.noop)
      .resolve(focus, Component.noop);
    assert.deepEqual(story.model.savedFilters.browser.recentIds, []);
  }).pipe(Effect.scoped, Effect.runPromise));

test("a deleted recent filter is removed while the browser is closed without starting a request", () =>
  Effect.gen(function* () {
    const deleted = { ...row(1), is_owner: true };
    const story = yield* workbenchStory({
      ...init(),
      browser: { ...initBrowser(), recentIds: [deleted.id, row(2).id] },
      writes: {
        generation: 1,
        panel: { _tag: "Delete", row: deleted, busy: true, error: null },
      },
    });
    story
      .send(
        action(
          savedFilterWrite(
            writes.Message.Deleted({ generation: 1, id: deleted.id }),
          ),
        ),
      )
      .expectNone();
    assert.deepEqual(story.model.savedFilters.browser.recentIds, [row(2).id]);
  }).pipe(Effect.scoped, Effect.runPromise));
