import { Notice } from "../../lib/request-state";
import { TableDraft, TableTools } from "@effective-analytics/table";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { TripCommentCounts } from "@effective-analytics/taxi-contracts/trip-comments";
import {
  TripSort,
  TripSummary,
} from "@effective-analytics/taxi-contracts/trips";
import { records, tripComments } from "./records";
import { VisibleTrips } from "./model";

const pageActions = {
  RouteChanged: {},
  ReloadRecords: {},
  CancelRecords: { generation: Schema.Int },
  Edit: tripComments.editor.messageFields.Edit,
  Post: tripComments.editor.messageFields.Post,
  CommentReadChanged: tripComments.editor.messageFields.CommentReadChanged,
  MoreComments: {},
  RetryComments: {},
  RetryDetail: {},
  ChangeTable: {
    sort: TripSort,
    scope: Schema.Literals(["refine", "preview"]),
    rules: Schema.String,
  },
};

const gridActions = {
  ...records.messageFields,
  EditTable: { draft: TableDraft },
  ChangeTools: { tools: TableTools },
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
