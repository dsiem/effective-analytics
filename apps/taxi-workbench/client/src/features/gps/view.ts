import { makeRadioGroup } from "effect/ui/kit";
import { GpsEndpoint } from "@effective-analytics/taxi-contracts/map-dataset";
import { Component, Mount } from "effect/ui";
import { Effect, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { segmentedControlClasses } from "@effective-analytics/workbench-ui";
import { ask } from "../../domain/analysis";
import { activityGradient } from "../../lib/map-colors";
import { icon } from "@effective-analytics/ui-controls";
import { card, error } from "../../ui/primitives";
import { mapInsights } from "./insights-view";
import { endpointName, frameKey, type Model } from "./model";
import { GpsMount, gpsHostId, type MapData } from "./mount";
import type { Html } from "effect/ui/html";
import { Message as M } from "./messages";

type H = Html.H<M>;

const Endpoint = makeRadioGroup({ value: GpsEndpoint });

type ViewInputs = Pick<MapData, "query" | "filters">;

function mapPanel(h: H, model: Model, { query, filters }: ViewInputs) {
  const { endpoint, revision } = model;
  const selected = Option.getOrNull(model.selected);
  const loading = AsyncResult.isWaiting(model.activity);
  const key = frameKey(query, endpoint, selected, revision);
  const ready = !loading && model.renderedKey === key;
  return h.div.class("relative").children(
    h.div
      .id(gpsHostId)
      .key(gpsHostId)
      .class("map-panel gps-panel")
      .attrs({
        role: "region",
        "aria-label": `GPS ${endpointName(endpoint)} density map`,
        "aria-busy": loading ? "true" : "false",
        "data-gps-ready": String(ready),
      })
      .onMount(
        GpsMount({
          query,
          endpoint,
          showDensity: model.showDensity,
          revision,
          selected,
          filters,
          key,
          waiting: model.activity.waiting,
        }),
      ),
    h.span.class("gps-layer-control").children(
      h.button
        .class("gps-layer-button")
        .attrs({
          type: "button",
          "aria-label": "Show density",
          "aria-pressed": model.showDensity ? "true" : "false",
          "aria-describedby": "gps-layer-tooltip",
        })
        .on("click", M.ToggledDensity())
        .children(icon(h, "layers")),
      h.span
        .id("gps-layer-tooltip")
        .attr("role", "tooltip")
        .class("wb-tooltip-panel gps-layer-tooltip")
        .children(
          model.showDensity ? "Show hexagon outlines" : "Show density colors",
        ),
    ),
    loading &&
      h.div
        .class("wb-loading map-loading")
        .children(h.p.attr("role", "status").children("Loading…")),
  );
}

function mapCard(h: H, model: Model, inputs: ViewInputs) {
  return card(
    h,
    [
      h.div.class("wb-panel-header border-b").children(
        h.div.children(
          h.h2.children(
            model.endpoint === "pickup"
              ? "Where journeys begin"
              : "Where journeys end",
          ),
          h.p
            .class("wb-panel-description")
            .children("Select an area to explore its trips."),
        ),
        h.div.class("flex items-center gap-3").children(
          Endpoint(h, {
            props: {
              value: model.endpoint,
              items: [{ value: "pickup" }, { value: "dropoff" }],
            },
            onEmit: {
              Picked: ({ value }) => M.SelectedEndpoint({ endpoint: value }),
            },
            view: (group) =>
              group
                .root(
                  h.div
                    .class(segmentedControlClasses.group)
                    .attr("aria-label", "GPS endpoint"),
                )
                .children(
                  group
                    .radio({
                      element: h.button.class(segmentedControlClasses.option),
                      value: "pickup",
                    })
                    .children("Pickups"),
                  group
                    .radio({
                      element: h.button.class(segmentedControlClasses.option),
                      value: "dropoff",
                    })
                    .children("Drop-offs"),
                ),
          }),
          ask(h, () => M.RequestedAnalysis(), "Ask Genie about trip hotspots"),
        ),
      ),
      mapPanel(h, model, inputs),
      h.div
        .class("wb-panel-footer border-t gps-legend")
        .children(
          h.span.children("Nearby GPS locations grouped into small areas"),
          model.showDensity &&
            h.span
              .class("flex items-center gap-1")
              .children(
                "Fewer",
                h.span
                  .class("h-2 w-28 rounded-sm")
                  .style({ background: activityGradient }),
                "More",
              ),
        ),
    ],
    "overflow-hidden",
  );
}

function gpsMap(h: H, model: Model, inputs: ViewInputs) {
  if (model.mapError) return [error(h, model.mapError, M.ClickedRetry())];
  const loadError = Option.getOrUndefined(AsyncResult.error(model.activity));
  return [
    h.div
      .class("gps-layout")
      .children(
        mapCard(h, model, inputs),
        loadError
          ? error(h, loadError, M.ClickedRetry())
          : mapInsights(h, model),
      ),
  ];
}
const Atlas = Mount.make("TaxiAtlas", {}, (host: HTMLElement) =>
  Effect.gen(function* () {
    host.textContent = "Loading taxi atlas…";
    const module = yield* Effect.tryPromise(
      () => import("./atlas/controller"),
    ).pipe(Effect.option);
    if (Option.isNone(module)) {
      host.textContent = "Unable to load the atlas. Close and reopen to retry.";
      return;
    }
    const dispose = module.value.mountAtlas(host);
    yield* Effect.addFinalizer(() => Effect.sync(dispose));
    yield* Effect.never;
  }).pipe(Effect.scoped, Effect.as(Component.noop)),
);

export const gpsMapView = (h: H, model: Model, inputs: ViewInputs) =>
  h.div.class("contents").children(
    h.div.class("flex flex-wrap items-center gap-3").children(
      h.button
        .class("rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted")
        .attr("type", "button")
        .on("click", M.ToggledAtlas())
        .children(model.atlas ? "Back to GPS map" : "Explore taxi atlas"),
      h.span
        .class("wb-panel-description")
        .children(
          model.atlas
            ? "NYC yellow taxis · Jan–Feb 2016 · Fixed public dataset, independent of filters"
            : "Explore a day in New York through three animated maps.",
        ),
    ),
    model.atlas
      ? h.div.key("atlas").class("taxi-atlas").onMount(Atlas())
      : gpsMap(h, model, inputs),
  );
