import { AsyncResult } from "effect/reactivity";
import type { SavedView } from "@effective-analytics/taxi-contracts/saved-views";
import type { Model } from "./browser-model";

export const searchId = "saved-view-search";
export const menuId = (id: string) => `saved-view-menu-${id}`;
export const rowDialogId = (id: string) => `saved-view-dialog-${id}`;
export const resultId = (id: string) => `saved-view-result-${id}`;

export function shortcutGroups(model: Model) {
  if (!AsyncResult.isSuccess(model.shortcuts) || model.shortcuts.waiting)
    return [];
  const data = model.shortcuts.value;
  const pinned = data.rows.filter((row) => row.pinned).slice(0, 5);
  const used = new Set(pinned.map((row) => row.id));
  const recent = model.recentIds.flatMap((id) => {
    const row = data.recents.find((entry) => entry.id === id);
    if (!row || used.has(id)) return [];
    used.add(id);
    return [row];
  });
  const fallback = recent.length
    ? []
    : data.rows.filter((row) => !used.has(row.id)).slice(0, 5);
  return [
    { title: "Pinned", rows: pinned },
    { title: "Recently used", rows: recent },
    {
      title: fallback.some((row) => row.pinned)
        ? "More saved views"
        : "Recently updated",
      rows: fallback,
    },
  ].filter((group) => group.rows.length);
}

export const visibleSavedViews = (
  model: Model,
  matches: readonly SavedView[],
) =>
  model.pickerMode === "Quick"
    ? shortcutGroups(model).flatMap((group) => group.rows)
    : matches;

export const rememberRecent = (ids: readonly string[], id: string) =>
  [id, ...ids.filter((entry) => entry !== id)].slice(0, 5);
