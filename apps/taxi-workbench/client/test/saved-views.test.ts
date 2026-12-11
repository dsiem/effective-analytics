import { commandArgs } from "./app-fixture";
import assert from "node:assert/strict";
import test from "node:test";

import { Option, Result, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { SavedView } from "@effective-analytics/taxi-contracts/saved-views";
import {
  savedViewWrite,
  Message as M,
} from "../src/features/saved-views/messages";
import { init as initBrowser } from "../src/features/saved-views/browser-model";
import {
  refreshBrowser,
  updateBrowser,
} from "../src/features/saved-views/browser-update";
import { init, Model } from "../src/features/saved-views/model";
import {
  rememberRecent,
  visibleSavedViews,
} from "../src/features/saved-views/picker";
import { updateSavedViews as update } from "../src/features/saved-views/update";

import { writes } from "../src/features/saved-views/workflow";

const context = { filters: {} };
const row = (index: number): SavedView => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  title: `View ${index}`,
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
const opened = () =>
  update(init(), M.SetPickerOpen({ open: true }), context).model;
const openedBrowser = () =>
  updateBrowser(initBrowser(), M.SetPickerOpen({ open: true })).model;
test("closing and reopening cannot accept a previous session's shortcut hydration", () => {
  const first = updateBrowser(
    openedBrowser(),
    M.SavedViewSearchChanged({ value: "first" }),
  ).model;
  const closed = updateBrowser(first, M.SetPickerOpen({ open: false })).model;
  const reopened = updateBrowser(closed, M.SetPickerOpen({ open: true })).model;
  const hydrated = updateBrowser(
    reopened,
    M.LoadedSavedViewShortcuts({
      version: first.shortcutVersion,
      result: Result.succeed({ rows: [row(1)], recents: [row(1)] }),
      recentIds: [row(1).id],
    }),
  ).model;
  assert.deepEqual(visibleSavedViews(hydrated, []), []);
  assert.deepEqual(hydrated.recentIds, []);
});

test("applying a view promotes only its ID and invalidates pending recent hydration", () => {
  const model = opened();
  const applied = update(
    { ...model, browser: { ...model.browser, recentIds: [row(1).id] } },
    M.RestoreView({ savedView: row(2) }),
    context,
  );
  assert.deepEqual(applied.model.browser.recentIds, [row(2).id, row(1).id]);
  assert.deepEqual(
    applied.model.selection,
    Option.some({
      id: row(2).id,
      title: row(2).title,
      filters: row(2).filters,
    }),
  );
  const late = update(
    applied.model,
    M.LoadedSavedViewShortcuts({
      version: model.browser.shortcutVersion,
      result: Result.succeed({ rows: [row(1)], recents: [row(1)] }),
      recentIds: [row(1).id],
    }),
    context,
  );
  assert.deepEqual(late.model.browser.recentIds, [row(2).id, row(1).id]);
  assert.deepEqual(rememberRecent(["1", "2", "3", "4", "5"], "3"), [
    "3",
    "1",
    "2",
    "4",
    "5",
  ]);
});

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
    visibleSavedViews(model, []).map((entry) => entry.id),
    [...pins.slice(0, 5).map((entry) => entry.id), row(30).id],
  );
  assert.deepEqual(
    visibleSavedViews(
      {
        ...model,
        shortcuts: AsyncResult.success(data, { waiting: true }),
      },
      [],
    ),
    [],
  );
  assert.deepEqual(
    visibleSavedViews(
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

test("refreshing an open list after deletion invalidates its cached pages and reloads shortcuts", () => {
  const browsing = updateBrowser(openedBrowser(), M.BrowseSavedViews()).model;
  const refreshed = refreshBrowser(browsing, row(1).id);
  assert.deepEqual(
    refreshed.commands?.map((command) => command.name),
    [
      "LoadSavedViewShortcuts",
      "@effective-analytics/workbench-ui/SavedViews/Taxi/Refresh",
    ],
  );
  assert.equal(commandArgs(refreshed.commands?.[0]).removedId, row(1).id);
});

test("a deleted recent view is removed while the browser is closed without starting a request", () => {
  const refreshed = refreshBrowser(
    { ...initBrowser(), recentIds: [row(1).id, row(2).id] },
    row(1).id,
  );
  assert.deepEqual(refreshed.model.recentIds, [row(2).id]);
  assert.equal(refreshed.commands?.length ?? 0, 0);
});

test("a saved-view draft accepts an empty title and freezes while saving", () => {
  const starting = update(init(), M.NewSavedView(), context);
  const created = update(
    starting.model,
    savedViewWrite(
      writes.Message.DraftPrepared({
        generation: starting.model.writes.generation,
        draft: {
          id: "f9ca0a62-e2bc-4bc6-b27a-8c37cdd7d784",
          filters: {},
          title: "",
          body: "",
          visibility: "private",
          version: null,
        },
      }),
    ),
    context,
  );
  assert.ok(Schema.is(Model)(created.model));
  const named = update(
    created.model,
    savedViewWrite(writes.Message.Change({ field: "title", value: "My view" })),
    context,
  );
  const saving = update(
    named.model,
    savedViewWrite(writes.Message.Save()),
    context,
  );
  for (const message of [
    savedViewWrite(
      writes.Message.Change({ field: "title", value: "Later name" }),
    ),
    savedViewWrite(
      writes.Message.Change({ field: "body", value: "Later finding" }),
    ),
    savedViewWrite(writes.Message.SetVisibility({ visibility: "shared" })),
    savedViewWrite(writes.Message.Cancel()),
    M.CloseSavedViewDialog(),
  ]) {
    const blocked = update(saving.model, message, context);
    assert.deepEqual(blocked.model.writes, saving.model.writes);
  }
  const failed = update(
    saving.model,
    savedViewWrite(
      writes.Message.WriteFailed({
        generation: saving.model.writes.generation,
        error: "Try again",
      }),
    ),
    context,
  );
  const retried = update(
    failed.model,
    savedViewWrite(
      writes.Message.Change({ field: "body", value: "Revised finding" }),
    ),
    context,
  );
  assert.equal(retried.model.writes.panel._tag, "Editor");
  assert.equal(retried.model.writes.panel.editor.draft.body, "Revised finding");
  const closed = update(
    failed.model,
    savedViewWrite(writes.Message.Cancel()),
    context,
  );
  assert.equal(closed.model.writes.panel._tag, "Browse");
});

test("saved views keep deletion open during a write and close it after success", () => {
  const savedView: SavedView = {
    id: "8aa0cc1a-6033-4fd0-9a61-908958570382",
    title: "View",
    body: "",
    filters: {},
    version: 1,
    pinned: false,
    visibility: "shared",
    author: null,
    is_owner: true,
    created_at: "",
    updated_at: "",
  };
  const opened = update(
    init(),
    savedViewWrite(writes.Message.Delete({ row: savedView })),
    context,
  );
  const busy = update(
    opened.model,
    savedViewWrite(writes.Message.Confirm()),
    context,
  );
  for (const message of [
    savedViewWrite(writes.Message.Cancel()),
    M.CloseSavedViewDialog(),
  ]) {
    const blocked = update(busy.model, message, context);
    assert.equal(blocked.model.writes.panel._tag, "Delete");
    assert.equal(blocked.model.writes.panel.row.id, savedView.id);
  }
  const deleted = update(
    busy.model,
    savedViewWrite(
      writes.Message.Deleted({
        generation: busy.model.writes.generation,
        id: savedView.id,
      }),
    ),
    context,
  );
  assert.equal(deleted.model.writes.panel._tag, "Browse");
});
