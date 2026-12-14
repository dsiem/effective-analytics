import { AsyncResult } from "effect/reactivity";
import { Schema } from "effect";
import { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";
import { Notice } from "../../lib/request-state";

export const RecentIds = Schema.Array(SavedFilter.fields.id).check(
  Schema.isMaxLength(5),
);
export const Shortcuts = Schema.Struct({
  rows: Schema.Array(SavedFilter),
  recents: Schema.Array(SavedFilter),
});
export const Model = Schema.Struct({
  query: Schema.String,
  pickerMode: Schema.Literals(["Quick", "Browse", "Search"]),
  shortcuts: AsyncResult.Schema({ success: Shortcuts, error: Notice }),
  shortcutVersion: Schema.Number,
  recentIds: RecentIds,
  pickerOpen: Schema.Boolean,
});
export type Model = typeof Model.Type;
export const init = (): Model => ({
  query: "",
  pickerMode: "Quick",
  shortcuts: AsyncResult.initial(),
  shortcutVersion: 0,
  recentIds: [],
  pickerOpen: false,
});
