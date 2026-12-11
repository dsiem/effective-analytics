import {
  TableDraft,
  TableTools,
  defaultTableTools,
} from "@effective-analytics/table";
import {
  decodeRefinement,
  refineTrips,
  type TripSummary,
} from "@effective-analytics/taxi-contracts/trips";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { TripCommentCounts } from "@effective-analytics/taxi-contracts/trip-comments";
import {
  TripSnapshot,
  TripSort,
} from "@effective-analytics/taxi-contracts/trips";
import { records, TripQuery } from "./records";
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
  draft: TableDraft,
  tools: TableTools,
  query: TripQuery,
  localQuery: Schema.String,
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
  draft: null,
  tools: defaultTableTools,
  query: { filters: {}, sort: "newest" },
  localQuery: "",
  inspectorFocus: "details",
  list: records.init(),
  selectedRow: Option.none(),
  lastPost: 0,
  visible: Option.none(),
  commentCounts: emptyCommentCounts(0),
});

// Scrolling and comment updates reuse the same ordered preview. Keep only the
// latest projection per batch so editing filters cannot retain old results.
const projections = new WeakMap<
  readonly TripSummary[],
  { key: string; rows: readonly TripSummary[] }
>();
export function visibleRows(model: Model) {
  const rows = previewRows(model.list.preview);
  const key = model.localQuery;
  if (!key) return rows;
  const cached = projections.get(rows);
  if (cached?.key === key) return cached.rows;
  const result = refineTrips(rows, decodeRefinement(key));
  projections.set(rows, { key, rows: result });
  return result;
}
