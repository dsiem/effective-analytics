import { Cancelled } from "@effective-analytics/workbench-ui/query-progress";
import { resetTableResult } from "@effective-analytics/table";
import { Command, Component, Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { Layer, Option, Schema } from "effect";
import { AppRoute } from "../../app/route";
import { emptyCommentCounts, init, Model } from "./model";
import { Message } from "./messages";
import { records, tripComments, tripDetail, TripQuery } from "./records";
import { LoadCommentCounts } from "./commands";
import { TripCommentEditor } from "./comment-editor";
import { applyTripRoute, reloadTrips, updateTrips } from "./update";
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
      provider: TripCommentEditor,
      onChange: ({ lastPost }) => Message.CommentWriterChanged({ lastPost }),
    },
  },
  queries: {
    detail: tripDetail.query(selectedTrip),
    comments: tripComments.query(selectedTrip),
  },
})
  .make({
    init: ({ props }) => applyTripRoute(init(), props.query, props.preview),
    onPropsChange: () => Message.RouteChanged(),
    update: ($, message) => {
      const { query } = $.props;
      switch (message._tag) {
        case "Edit":
        case "Post":
        case "CommentReadChanged":
          return $.send(TripCommentEditor, message);
        case "RouteChanged":
          return applyTripRoute($.model, query, $.props.preview);
        case "CancelRecords": {
          const { previousOrder, list } = $.model;
          if (
            list.preview._tag !== "Loading" ||
            list.loadGeneration !== message.generation
          )
            return $.model;
          if (previousOrder)
            return $.evolve({
              previousOrder: null,
              query: previousOrder.query,
              list: {
                loadGeneration: list.loadGeneration + 1,
                preview: previousOrder.list.preview,
              },
              tools: resetTableResult($.model.tools),
              selectedRow: Option.none(),
              visible: Option.none(),
              commentCounts: emptyCommentCounts($.model.commentCounts.version),
            }).run(
              Router.patchSearch(
                AppRoute,
                AppRoute.Trips(),
                { sort: previousOrder.query.sort },
                { history: "replace" },
              ).pipe(Command.asNoop),
            );
          return $.evolve({
            list: records.update(
              $.model.list,
              records.Message.RecordsFinished({
                generation: message.generation,
                result: { _tag: "Failed", error: Cancelled.make({}) },
              }),
            ),
          });
        }
        case "ReloadRecords":
          return reloadTrips($.model, $.model.query);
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
    subscriptions: ({ model }) => records.subscriptions(model.list),
    view: (h, model) =>
      h.div
        .class("contents")
        .children(
          tripsView(h, model),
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
