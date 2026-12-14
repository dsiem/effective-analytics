import { pendingQuery } from "@effective-analytics/workbench-ui/query-progress";
import { chartSkeleton, skeleton } from "@effective-analytics/workbench-ui";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Router, UiHttpApi } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import {
  Filters,
  sameFilters,
} from "@effective-analytics/taxi-contracts/filters";
import { AppRoute } from "../../app/route";
import { ApiClient, withUiRequestDeadline } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { cancelledReport, reportFailure } from "../../ui/report-progress";
import { card } from "../../ui/primitives";
import { ReportContext } from "../genie/conversation";
import { breakdown, Message, refinement, Settings } from "./model";
import { patternsView } from "./view";

class TripPatterns extends UiHttpApi.QueryService<TripPatterns>()(
  "TripPatterns",
  {
    api: AppApi,
    client: ApiClient,
    group: "analytics",
    endpoint: "patterns",
    staleTime: 0,
  },
) {
  static override readonly layer = this.toLayer(
    withUiRequestDeadline(this),
  ).pipe(Layer.provide(super.layer));
}

const Refresh = Command.make(
  "RefreshPatterns",
  { args: { filters: Filters } },
  ({ filters }) =>
    TripPatterns.invalidate({ query: filters }).pipe(Effect.as(Component.noop)),
);

export const PatternsPage = Html.component({
  name: "PatternsPage",
  props: Schema.Struct({ filters: Filters, settings: Settings }),
  model: Schema.Struct({ cancelled: Schema.Boolean }),
  message: Message,
  queries: {
    patterns: {
      query: TripPatterns,
      args: ({ props, model }) =>
        model.cancelled ? undefined : { query: props.filters },
      dropPrevious: true,
      restore: false,
    },
  },
})
  .make({
    onPropsChange: ({ filters }, previous) =>
      sameFilters(filters, previous.filters)
        ? undefined
        : Message.FiltersChanged(),
    init: () => ({ cancelled: false }),
    update: ($, message) => {
      if (message._tag === "Cancel") return $.evolve({ cancelled: true });
      if (
        message._tag === "FiltersChanged" ||
        (message._tag === "Retry" && $.model.cancelled)
      )
        return $.evolve({ cancelled: false });
      if (message._tag === "Retry")
        return $.run(Refresh.make({ filters: $.props.filters }));
      const { distanceBand, fareBand, durationBand, metric } = message.settings;
      return $.run(
        Router.patchSearch(
          AppRoute,
          AppRoute.Patterns(),
          { distanceBand, fareBand, durationBand, metric },
          { history: "replace" },
        ).pipe(Command.asNoop),
      );
    },
    view: (h, model) => {
      if (model.cancelled) return cancelledReport(h, Message.Retry());
      const { filters, settings } = h.props;
      const loading = () =>
        h.div
          .class("patterns")
          .children(
            h.div
              .attr("aria-busy", "true")
              .children(
                card(
                  h,
                  [
                    h.div
                      .class("pattern-stats")
                      .children(
                        [
                          "All matching trips",
                          "Fare revenue",
                          "Avg. fare",
                          "Avg. distance",
                          "Avg. duration",
                        ].map((label) =>
                          h.div.children(
                            h.p.class("wb-muted text-xs mb-2").children(label),
                            skeleton(h, "65%", "1.5rem"),
                          ),
                        ),
                      ),
                  ],
                  "pattern-summary",
                ),
                h.div
                  .class("pattern-charts")
                  .children(
                    chartSkeleton(h, "Fare by distance"),
                    chartSkeleton(h, "Trip duration"),
                  ),
              ),
            pendingQuery(
              h,
              "trip patterns",
              JSON.stringify(filters),
              Message.Cancel(),
            ),
          );
      return AsyncResult.matchWithError(h.queries.patterns, {
        onInitial: loading,
        onError: (cause, { waiting }) =>
          waiting
            ? loading()
            : reportFailure(
                h,
                "Trip patterns",
                failure(cause),
                Message.Retry(),
              ),
        onDefect: () =>
          reportFailure(
            h,
            "Trip patterns",
            "Unable to load trip patterns.",
            Message.Retry(),
          ),
        onSuccess: ({ value, waiting }) => {
          if (waiting) return loading();
          if (!value.length)
            return card(
              h,
              ["No pickups here. Try another ZIP code or a wider date range."],
              "p-10 text-center wb-muted",
            );
          const data = breakdown(value, settings);
          return ReportContext(h, {
            props: {
              filters,
              context: {
                page: "patterns",
                title: "Trip patterns",
                data: JSON.stringify({
                  metric: settings.metric ?? "trips",
                  selection: refinement(settings),
                  selected: data.selected,
                  all: data.all,
                }),
              },
            },
            view: () => patternsView(h, data, settings, filters),
          });
        },
      });
    },
  })
  .pipe(Component.provide(TripPatterns.layer));
