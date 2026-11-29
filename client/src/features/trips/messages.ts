import { Notice } from "../../lib/request-state";
import { Schema } from "effect";
import { UiSchema } from "@effect/ui";
import { TripCommentCounts } from "@dsiem/taxi-contracts/trip-comments";
import { TripSummary } from "@dsiem/taxi-contracts/trips";
import { inspection, records } from "./records";
import { Sort, VisibleTrips } from "./model";

export const messages = {
  ReloadRecords: {},
  ...records.messageFields,
  ...inspection.messageFields,
  MoreComments: {},
  RetryComments: {},
  RetryDetail: {},
  TripsScrolled: { visible: VisibleTrips, generation: Schema.Int },
  SortTrips: { sort: Sort },
  InspectTrip: { trip: TripSummary },
  InspectComments: { trip: TripSummary },
  RetryCommentCounts: {},
  LoadedCommentCounts: {
    version: Schema.Int,
    result: Schema.Result(TripCommentCounts, Notice),
  },
};

export const Message = UiSchema.TaggedEnum(messages);
export type Message = typeof Message.Type;
