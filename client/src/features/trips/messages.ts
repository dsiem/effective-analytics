import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "@effect/ui";
import { TripCommentCounts } from "@dsiem/taxi-contracts/trip-comments";
import { TripSummary } from "@dsiem/taxi-contracts/trips";
import { records, tripComments } from "./records";
import { Sort, VisibleTrips } from "./model";

const pageActions = {
  ReloadRecords: {},
  Edit: tripComments.editor.messageFields.Edit,
  Post: tripComments.editor.messageFields.Post,
  CommentReadChanged: tripComments.editor.messageFields.CommentReadChanged,
  MoreComments: {},
  RetryComments: {},
  RetryDetail: {},
  SortTrips: { sort: Sort },
};

const gridActions = {
  ...records.messageFields,
  CommentWriterChanged: { lastPost: Schema.Int },
  Close: {},
  TripsScrolled: { visible: VisibleTrips, generation: Schema.Int },
  InspectTrip: { trip: TripSummary },
  InspectComments: { trip: TripSummary },
  RetryCommentCounts: {},
  LoadedCommentCounts: {
    version: Schema.Int,
    result: Schema.Result(TripCommentCounts, Notice),
  },
};

export const Message = UiSchema.TaggedEnum({ ...pageActions, ...gridActions });
export type GridAction = Extract<
  typeof Message.Type,
  { _tag: keyof typeof gridActions }
>;
export type Message = typeof Message.Type;
