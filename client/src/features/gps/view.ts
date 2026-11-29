import { makeRadioGroup } from "@effect/ui-kit/RadioGroup";
import { GpsEndpoint } from "@dsiem/taxi-contracts/map-dataset";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { ask } from "../../domain/analysis";
import { activityColors } from "../../lib/map-colors";
import { card, error } from "../../ui/primitives";
import { gpsContext } from "./context";
import { mapInsights } from "./insights-view";
import { dataKey, endpointName, frameKey, type Model } from "./model";
import { GpsMount, gpsHostId, type MapData } from "./mount";
import type { Html } from "@effect/ui/html";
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
  return h.div
    .class("relative")
    .attr("aria-busy", String(loading))
    .children(
      h.div
        .id(gpsHostId)
        .key(gpsHostId)
        .class("map-panel gps-panel")
        .attrs({
          role: "region",
          "aria-label": `GPS ${endpointName(endpoint)} density map`,
          "data-gps-ready": String(ready),
          "data-gps-key": ready ? dataKey(query, endpoint) : "",
        })
        .onMount(
          GpsMount({
            query,
            endpoint,
            revision,
            selected,
            filters,
            key,
            waiting: model.activity.waiting,
          }),
        ),
      loading &&
        h.div
          .class("map-updating")
          .attr("role", "status")
          .children(`Updating ${endpointName(endpoint)}…`),
    );
}

function mapCard(h: H, model: Model, inputs: ViewInputs) {
  const analysis = gpsContext(model, inputs.filters);
  return card(
    h,
    [
      h.div.class("panel-header border-b").children(
        h.div.children(
          h.h2.children(
            model.endpoint === "pickup"
              ? "Where journeys begin"
              : "Where journeys end",
          ),
          h.p
            .class("muted text-xs mt-1")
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
                .root(h.div.class("tabs").attr("aria-label", "GPS endpoint"))
                .children(
                  group
                    .radio({ element: h.button.class("tab"), value: "pickup" })
                    .children("Pickups"),
                  group
                    .radio({ element: h.button.class("tab"), value: "dropoff" })
                    .children("Drop-offs"),
                ),
          }),
          ask(
            h,
            (context, question) => M.RequestedAnalysis({ context, question }),
            "Ask Genie about trip hotspots",
            analysis,
            "Explain the spatial pattern and the selected area, including any limits of this map.",
          ),
        ),
      ),
      mapPanel(h, model, inputs),
      h.div
        .class("panel-footer border-t gps-legend")
        .children(
          h.span.children("Nearby GPS locations grouped into small areas"),
          h.span
            .class("flex items-center gap-1")
            .children(
              "Fewer",
              ...activityColors.map((color) =>
                h.span.class("h-2 w-5 rounded-sm").style({ background: color }),
              ),
              "More",
            ),
        ),
    ],
    "overflow-hidden",
  );
}

function gpsMap(h: H, model: Model, inputs: ViewInputs) {
  const loadError = Option.getOrElse(
    AsyncResult.error(model.activity),
    () => model.mapError,
  );
  if (loadError) return [error(h, loadError, M.ClickedRetry())];
  return [
    h.div
      .class("gps-layout")
      .children(mapCard(h, model, inputs), mapInsights(h, model)),
  ];
}
export const gpsMapView = (h: H, model: Model, inputs: ViewInputs) =>
  h.div.class("contents").children(gpsMap(h, model, inputs));
