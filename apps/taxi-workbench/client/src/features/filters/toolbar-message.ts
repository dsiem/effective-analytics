import { Schema } from "effect";
import { Message as Saved } from "../saved-filters/messages";
import { Message as Edit } from "./messages";
export const LoadMoreFilters = Schema.TaggedStruct("LoadMoreFilters", {});
export const RefreshSavedFilters = Schema.TaggedStruct(
  "RefreshSavedFilters",
  {},
);
export const SavedFiltersChanged = Schema.TaggedStruct(
  "SavedFiltersChanged",
  {},
);
export const LeftLoadMore = Schema.TaggedStruct("LeftLoadMore", {});
export const ToolbarMessage = Schema.Union([
  Saved,
  Edit,
  LoadMoreFilters,
  RefreshSavedFilters,
  SavedFiltersChanged,
  LeftLoadMore,
]);
export type ToolbarMessage = typeof ToolbarMessage.Type;
