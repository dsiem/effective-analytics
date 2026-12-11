import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Router, UiHttpApi } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppApi } from "@effective-analytics/taxi-contracts/api";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { AppRoute } from "../../app/route";
import { ApiClient, withUiRequestDeadline } from "../../lib/api-client";
import { failure } from "../../lib/command-result";
import { card, error, loading } from "../../ui/primitives";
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
  model: Schema.Null,
  message: Message,
  queries: {
    patterns: {
      query: TripPatterns,
      args: ({ props }) => ({ query: props.filters }),
      dropPrevious: true,
      restore: false,
    },
  },
})
  .make({
    init: () => null,
    update: ($, message) => {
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
    view: (h) => {
      const { filters, settings } = h.props;
      return AsyncResult.matchWithError(h.queries.patterns, {
        onInitial: () => loading(h),
        onError: (cause) => error(h, failure(cause), Message.Retry()),
        onDefect: () =>
          error(h, "Unable to load trip patterns.", Message.Retry()),
        onSuccess: ({ value, waiting }) => {
          if (waiting) return loading(h);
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
