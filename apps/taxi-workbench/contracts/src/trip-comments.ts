import { Schema } from "effect";
import {
  CommentCounts,
  CommentCursor,
  commentSchemas,
} from "@effective-analytics/workbench-core/contracts";
import { TripSnapshot } from "./trips.js";

export {
  CommentCursor as TripCommentCursor,
  CommentCounts as TripCommentCounts,
};
export const { Input: TripCommentInput } = commentSchemas({
  trip: TripSnapshot,
});
// Older writers serialized non-finite measures as null. Preserve the note and the unknown value.
export const StoredTripSnapshot = Schema.Struct({
  ...TripSnapshot.fields,
  distance: Schema.NullOr(Schema.Finite),
  fare: Schema.NullOr(Schema.Finite),
  duration: Schema.NullOr(Schema.Finite),
});
export const { Comment: TripComment, Page: TripComments } = commentSchemas({
  trip: StoredTripSnapshot,
});
export type TripCommentInput = typeof TripCommentInput.Type;
export type TripComment = typeof TripComment.Type;
export type TripComments = typeof TripComments.Type;

export const TripCommentSearch = Schema.Struct({
  tripId: TripSnapshot.fields.trip_id,
  cursor: Schema.optionalKey(Schema.fromJsonString(CommentCursor)),
});
export type TripCommentSearch = typeof TripCommentSearch.Type;
export const tripCommentCountLimit = 25;
export const TripCommentCountSearch = Schema.Struct({
  tripIds: Schema.fromJsonString(
    Schema.Array(TripSnapshot.fields.trip_id).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(tripCommentCountLimit),
    ),
  ),
});
export type TripCommentCountSearch = typeof TripCommentCountSearch.Type;
