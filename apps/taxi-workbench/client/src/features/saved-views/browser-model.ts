import { AsyncResult } from "effect/reactivity";
import { Schema } from "effect";
import { SavedView } from "@effective-analytics/taxi-contracts/saved-views";
import { Notice } from "../../lib/request-state";

export const RecentIds = Schema.Array(SavedView.fields.id).check(
  Schema.isMaxLength(5),
);
export const Shortcuts = Schema.Struct({
  rows: Schema.Array(SavedView),
  recents: Schema.Array(SavedView),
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
