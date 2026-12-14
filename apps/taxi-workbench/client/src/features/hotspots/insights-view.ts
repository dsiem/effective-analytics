import { skeleton } from "@effective-analytics/workbench-ui";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import type {
  GpsEndpoint,
  MapSummary,
} from "@effective-analytics/taxi-contracts/map-dataset";
import { formatCompactNumber, money, formatInteger } from "../../lib/format";
import { button, card } from "../../ui/primitives";
import { dataKey, endpointName, type Model } from "./model";
import type { Html } from "effect/ui/html";
import { Message as M } from "./messages";

type H = Html.H<M>;

function tripCoverage(h: H, endpoint: GpsEndpoint, data: MapSummary | null) {
  const matching = data?.matchingTrips ?? 0;
  const located = data?.locatedTrips ?? 0;
  return card(
    h,
    [
      h.p
        .class("wb-muted text-xs")
        .children(`Recorded ${endpointName(endpoint)}`),
      h.p.class("gps-total").children(formatCompactNumber(located)),
      h.p
        .class("wb-muted text-xs mt-2")
        .children(
          `${formatInteger(matching - located)} trips have no usable ${endpoint === "pickup" ? "pickup" : "drop-off"} GPS in the NYC region.`,
        ),
      ...(data?.truncated
        ? [
            h.p
              .class("wb-muted text-xs mt-2")
              .children(
                `Showing the ${formatInteger(data.loaded)} busiest of ${formatInteger(data.totalCells)} areas, covering ${formatInteger(data.shownTrips)} locations.`,
              ),
          ]
        : []),
    ],
    "p-5",
  );
}

function selectedArea(h: H, selection: Model["selectedCell"], key: string) {
  const selected = Option.getOrUndefined(selection);
  const metric = (label: string, value: string) =>
    h.div.children(
      h.dt.class("wb-muted text-xs").children(label),
      h.dd.class("gps-value").children(value),
    );
  return card(
    h,
    selected
      ? [
          h.div.class("flex items-center justify-between gap-2 mb-4").children(
            h.h2.children("Selected area"),
            button(h, {
              label: "Clear",
              onClick: M.GpsSelect({ key, id: null }),
              variant: "ghost",
            }),
          ),
          h.p
            .class("wb-muted text-xs mb-4")
            .children(
              selected.zip
                ? `Common ZIP area ${selected.zip}`
                : "Outside ZIP-area coverage",
            ),
          h.dl
            .class("gps-metrics")
            .children(
              metric("Trips", formatInteger(selected.trips)),
              metric("Average fare", money(selected.avg_fare, 2)),
              metric(
                "Average distance",
                `${selected.avg_distance.toFixed(1)} mi`,
              ),
              metric(
                "Area center",
                `${selected.latitude.toFixed(3)}, ${selected.longitude.toFixed(3)}`,
              ),
            ),
          h.p
            .class("wb-muted text-xs mt-4")
            .children(
              "Fare excludes tips and tolls. This area can span more than one ZIP code.",
            ),
        ]
      : [
          h.h2.children("Explore an area"),
          h.p
            .class("wb-muted text-sm mt-2")
            .children(
              "Select a hexagon on the map, or choose one of the busiest areas below.",
            ),
        ],
    "p-5",
  );
}

function busiestAreas(h: H, model: Model, key: string) {
  const data = Option.getOrUndefined(AsyncResult.value(model.activity));
  return card(
    h,
    [
      h.h2.children("Busiest areas"),
      h.div.class("mt-3").children(
        (data?.cells ?? []).slice(0, 5).map((cell, index) =>
          h.button
            .key(cell.id)
            .class("gps-area")
            .on("click", M.GpsSelect({ key, id: cell.id }))
            .attr(
              "aria-pressed",
              cell.id === Option.getOrUndefined(model.selected)
                ? "true"
                : "false",
            )
            .attr(
              "aria-label",
              `Area ${index + 1}, ${formatInteger(cell.trips)} ${endpointName(model.endpoint)}`,
            )
            .children(
              h.span.class("rank").children(String(index + 1)),
              h.span
                .class("gps-area-label")
                .children(
                  h.span.children(
                    cell.zip ? `Near ${cell.zip}` : "Outside ZIP coverage",
                  ),
                  h.small
                    .class("wb-muted")
                    .children(
                      `${cell.latitude.toFixed(3)}, ${cell.longitude.toFixed(3)}`,
                    ),
                ),
              h.span
                .class("text-sm font-semibold")
                .children(formatCompactNumber(cell.trips)),
            ),
        ),
      ),
      ...(!data?.locatedTrips
        ? [
            h.p
              .class("wb-muted text-sm mt-2")
              .children("No recorded GPS locations match these filters."),
          ]
        : []),
    ],
    "p-5",
  );
}

export function mapInsights(h: H, model: Model) {
  const loading = AsyncResult.isWaiting(model.activity);
  const key = dataKey(model.query, model.endpoint, model.revision);
  return h.aside
    .class("gps-insights")
    .attr("aria-label", "GPS map insights")
    .attr("aria-busy", loading ? "true" : "false")
    .children(
      loading
        ? [
            card(
              h,
              [skeleton(h, "60%"), skeleton(h, "42%", "2rem"), skeleton(h)],
              "space-y-4 p-5",
            ),
            card(h, [skeleton(h, "100%", "10rem")], "p-5"),
          ]
        : [
            tripCoverage(
              h,
              model.endpoint,
              Option.getOrNull(AsyncResult.value(model.activity)),
            ),
            selectedArea(h, model.selectedCell, key),
            busiestAreas(h, model, key),
            h.p
              .class("wb-muted text-xs")
              .children(
                "Dates and ZIP filters apply to pickups, including when viewing drop-offs. Locations are recorded endpoints, not driving routes.",
              ),
          ],
    );
}
