import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { TripCommentCounts } from "@dsiem/taxi-contracts/trip-comments";
import { TripSnapshot, TripSort } from "@dsiem/taxi-contracts/trips";
import { records } from "./records";
import { Notice } from "../../lib/request-state";

export const Sort = TripSort;
export const VisibleTrips = Schema.Struct({
  first: Schema.Int,
  last: Schema.Int,
});
const CommentCounts = Schema.Struct({
  data: AsyncResult.Schema({ success: TripCommentCounts, error: Notice }),
  version: Schema.Int,
});
export const emptyCommentCounts = (
  version: number,
): typeof CommentCounts.Type => ({ version, data: AsyncResult.initial() });
export const Model = Schema.Struct({
  inspectorFocus: Schema.Literals(["details", "comments"]),
  list: records.Model,
  selectedRow: Schema.Option(TripSnapshot),
  lastPost: Schema.Int,
  visible: Schema.Option(VisibleTrips),
  commentCounts: CommentCounts,
});

export type Model = typeof Model.Type;
export const previewRows = (preview: Model["list"]["preview"]) =>
  preview._tag === "Idle" ? [] : preview.rows;

export const init = (): Model => ({
  inspectorFocus: "details",
  list: records.init(),
  selectedRow: Option.none(),
  lastPost: 0,
  visible: Option.none(),
  commentCounts: emptyCommentCounts(0),
});
