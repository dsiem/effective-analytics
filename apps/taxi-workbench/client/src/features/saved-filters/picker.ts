import { AsyncResult } from "effect/reactivity";
import type { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import type { Model } from "./browser-model";

export const searchId = "saved-filter-search";
export const menuId = (id: string) => `saved-filter-menu-${id}`;
export const rowDialogId = (id: string) => `saved-filter-dialog-${id}`;
export const resultId = (id: string) => `saved-filter-result-${id}`;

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
        ? "More saved filters"
        : "Recently updated",
      rows: fallback,
    },
  ].filter((group) => group.rows.length);
}

export const visibleSavedFilters = (
  model: Model,
  matches: readonly SavedFilter[],
) =>
  model.pickerMode === "Quick"
    ? shortcutGroups(model).flatMap((group) => group.rows)
    : matches;

export const rememberRecent = (ids: readonly string[], id: string) =>
  [id, ...ids.filter((entry) => entry !== id)].slice(0, 5);
