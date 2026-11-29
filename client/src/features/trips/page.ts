import { Command, Component, Router, Subscription } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Layer, Option, Schema, Stream } from "effect";
import { AppRoute } from "../../app/route";
import { init, Model } from "./model";
import { Message } from "./messages";
import { records, tripComments, tripDetail, TripQuery } from "./records";
import { LoadCommentCounts } from "./commands";
import { TripCommentEditor } from "./comment-editor";
import { reloadTrips, updateTrips } from "./update";
import { tripsView } from "./view";
import { inspectorView } from "./inspector";

const selectedTrip = ({ model }: { model: Model }) =>
  Option.getOrUndefined(model.selectedRow);

export const TripsPage = Html.component({
  name: "TripsPage",
  restore: false,
  props: Schema.Struct({ query: TripQuery, mobile: Schema.Boolean }),
  model: Model,
  message: Message,
  reads: {
    comments: {
      owner: TripCommentEditor,
      onChange: ({ lastPost }) => Message.CommentWriterChanged({ lastPost }),
    },
  },
  queries: {
    detail: tripDetail.query(selectedTrip),
    comments: tripComments.query(selectedTrip),
  },
})
  .make({
    init,
    update: ($, message) => {
      const { query } = $.props;
      switch (message._tag) {
        case "Edit":
        case "Post":
        case "CommentReadChanged":
          return $.send(TripCommentEditor, message);
        case "ReloadRecords":
          return reloadTrips($.model, query);
        case "MoreComments":
          return $.loadMore("comments");
        case "RetryDetail":
        case "RetryComments": {
          const selected = selectedTrip($);
          if (!selected) return $.model;
          return $.run(
            message._tag === "RetryDetail"
              ? tripDetail.refresh(selected)
              : tripComments.refresh(selected),
          );
        }
        case "SortTrips":
          return $.run(
            Command.asNoop(
              Router.push(
                AppRoute,
                AppRoute.Trips({
                  search: { ...query.filters, sort: message.sort },
                }),
              ),
            ),
          );
      }
      const next = updateTrips($.model, message);
      const step = $.set(next.model).run(...(next.commands ?? []));
      return message._tag === "InspectTrip" ||
        message._tag === "InspectComments"
        ? step.send(
            TripCommentEditor,
            tripComments.editor.Message.ClearCommentNotice(),
          )
        : step;
    },
    subscriptions: ({ model, props: { query } }) => [
      Subscription.make(
        "trip-query",
        [
          query.filters.from ?? null,
          query.filters.to ?? null,
          query.filters.zip ?? null,
          query.sort,
        ],
        () => Stream.succeed(Message.ReloadRecords()),
      ),
      ...records.subscriptions(model.list),
    ],
    view: (h, model) =>
      h.div
        .class("contents")
        .children(
          tripsView(h, model, { ...h.props.query, mobile: h.props.mobile }),
          inspectorView(h, model, h.reads.comments.editor, h.queries),
        ),
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(
        LoadCommentCounts.layer,
        tripDetail.layer,
        tripComments.layer,
      ),
    ),
  );
