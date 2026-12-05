import { resetTableResult } from "@dsiem/workbench-ui";
import { Command, Component, Router, Subscription } from "effect/ui";
import { Html } from "effect/ui/html";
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

function changeTable(
  sort: typeof TripQuery.Type.sort,
  scope: "refine" | "preview",
  rules: string,
) {
  return Router.patchSearch(
    AppRoute,
    AppRoute.Trips(),
    {
      sort,
      preview: scope === "preview" && rules ? rules : undefined,
      refine: scope === "refine" && rules ? rules : undefined,
    },
    { history: "push" },
  ).pipe(Command.asNoop);
}

export const TripsPage = Html.component({
  name: "TripsPage",
  restore: false,
  props: Schema.Struct({
    query: TripQuery,
    preview: Schema.String,
  }),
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
        case "ChangeTable":
          return $.evolve({
            draft: null,
            tools: resetTableResult($.model.tools),
          }).run(changeTable(message.sort, message.scope, message.rules));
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
    subscriptions: ({ model, props: { query, preview } }) => [
      Subscription.make(
        "trip-query",
        [
          query.filters.from ?? null,
          query.filters.to ?? null,
          query.filters.zip ?? null,
          query.sort,
          query.refine ?? null,
        ],
        () => Stream.succeed(Message.ReloadRecords()),
      ),
      Subscription.make("trip-preview", preview, () =>
        Stream.succeed(Message.PreviewChanged({ preview })),
      ),
      ...records.subscriptions(model.list),
    ],
    view: (h, model) =>
      h.div
        .class("contents")
        .children(
          tripsView(h, model, h.props.query),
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
