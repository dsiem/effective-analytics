import { Command, Component, Router, Subscription } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Layer, Option, Schema, Stream } from "effect";
import { Filters } from "@dsiem/taxi-contracts/filters";
import { AppRoute } from "../../app/route";
import { Sort, init, Model } from "./model";
import { Message } from "./messages";
import { inspection, records } from "./records";
import { LoadCommentCounts } from "./commands";
import { reloadTrips, updateTrips } from "./update";
import { tripsView } from "./view";
import { inspectorView } from "./inspector";

export const TripsPage = Html.component({
  name: "TripsPage",
  restore: false,
  props: Schema.Struct({
    filters: Filters,
    sort: Sort,
    mobile: Schema.Boolean,
  }),
  model: Model,
  message: Message,
  queries: inspection.queries,
})
  .make({
    init,
    update: ($, message) => {
      const { filters, sort } = $.props;
      if (message._tag === "MoreComments") return $.loadMore("comments");
      if (message._tag === "RetryDetail" || message._tag === "RetryComments") {
        const command =
          message._tag === "RetryDetail"
            ? inspection.refreshDetail
            : inspection.refreshComments;
        return Option.isSome($.model.selectedRow)
          ? $.run(command.make({ row: $.model.selectedRow.value }))
          : $.model;
      }
      if (message._tag === "SortTrips")
        return $.run(
          Command.asNoop(
            Router.push(
              AppRoute,
              AppRoute.Trips({ search: { ...filters, sort: message.sort } }),
            ),
          ),
        );
      const next =
        message._tag === "ReloadRecords"
          ? reloadTrips($.model, { filters, sort })
          : updateTrips($.model, message);
      return $.set(next.model).run(...(next.commands ?? []));
    },
    subscriptions: ({ model, props }) => [
      Subscription.make(
        "trip-query",
        [
          props.filters.zip ?? null,
          props.filters.from ?? null,
          props.filters.to ?? null,
          props.sort,
        ],
        () => Stream.succeed(Message.ReloadRecords()),
      ),
      ...records.subscriptions(model),
    ],
    view: (h, model) =>
      h.div
        .class("contents")
        .children(
          tripsView(h, model, h.props),
          inspectorView(h, model, h.queries),
        ),
  })
  .pipe(
    Component.provide(Layer.merge(LoadCommentCounts.layer, inspection.layer)),
  );
