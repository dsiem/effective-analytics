import { Schema } from "effect";
import { Message as Saved } from "../saved-views/messages";
import { Message as Edit } from "./messages";
export const LoadMoreViews = Schema.TaggedStruct("LoadMoreViews", {});
export const RefreshViewList = Schema.TaggedStruct("RefreshViewList", {});
export const FindingsChanged = Schema.TaggedStruct("FindingsChanged", {});
export const LeftLoadMore = Schema.TaggedStruct("LeftLoadMore", {});
export const ToolbarMessage = Schema.Union([
  Saved,
  Edit,
  LoadMoreViews,
  RefreshViewList,
  FindingsChanged,
  LeftLoadMore,
]);
export type ToolbarMessage = typeof ToolbarMessage.Type;
