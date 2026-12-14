import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { OverviewResult } from "./query";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import { Zip } from "@effective-analytics/taxi-contracts/schema";
import {
  metricGrid,
  segmentedControlClasses,
  seriesChart,
} from "@effective-analytics/workbench-ui";
import { recordGrid } from "@effective-analytics/table";
import { ask } from "../../domain/analysis";
import { AppRoute, tripsHref } from "../../app/route";
import { money, formatInteger, formatTripCount } from "../../lib/format";
import { failure } from "../../lib/command-result";
import { icon } from "@effective-analytics/ui-controls";
import {
  button,
  type Child,
  card,
  error,
  loading,
  panelHeader,
} from "../../ui/primitives";
import {
  dailyChartContext,
  hourlyChartContext,
  zonesChartContext,
} from "./context";
import { makeTabs } from "effect/ui/kit";
import { dailySeries, hourlySeries, tripMetrics } from "./report";
import { Series, type Model } from "./model";
import type { Html } from "effect/ui/html";
import { Message as M } from "./messages";

const MetricTabs = makeTabs({ value: Series });
type H = Html.H<M>;

const isZip = Schema.is(Zip);

function zoneLink(h: H, filters: Filters, zip: string) {
  // Missing ZIPs are a Records value, never a five-digit workspace filter.
  const missing = zip === "Unknown";
  if (!missing && !isZip(zip)) return "—";
  const href = missing
    ? tripsHref(filters, {
        match: "all",
        filters: [{ field: "pickup_zip", op: "in", values: [zip] }],
        sorts: [],
      })
    : tripsHref({ ...filters, zip });
  return h.a
    .attr("href", href)
    .attr(
      "aria-label",
      missing ? "View trips without a pickup ZIP" : `View trips in ${zip}`,
    )
    .class("wb-btn wb-btn-ghost wb-btn-icon")
    .children(icon(h, "arrow-up-right"));
}

type ViewInputs = {
  readonly overview: OverviewResult;
  readonly filters: Filters;
  readonly mobile: boolean;
};

function overviewData(
  h: H,
  model: Model,
  { filters, mobile }: ViewInputs,
  data: Overview,
): Child<M>[] {
  const { summary, daily, hourly, zones, queriedAt } = data;
  const series = model.series;
  const dailyChart = dailySeries(series);
  const busiestHour = hourly.reduce<(typeof hourly)[number] | undefined>(
    (peak, row) => (!peak || row.trips > peak.trips ? row : peak),
    undefined,
  );
  const leadingZones = zones.slice(0, 5);
  const leadingTrips = leadingZones.reduce((sum, zone) => sum + zone.trips, 0);
  const leadingShare = new Intl.NumberFormat("en-US", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(leadingTrips / (summary.trips || 1));
  return [
    metricGrid(h, summary, tripMetrics(h)),
    ...(summary.trips === 0
      ? [
          card(
            h,
            ["No pickups here. Try another ZIP code or a wider date range."],
            "p-10 text-center wb-muted",
          ),
        ]
      : [
          h.div.class("dashboard-grid").children(
            card(
              h,
              [
                MetricTabs(h, {
                  key: "daily-metric",
                  props: {
                    tabs: [{ value: "trips" }, { value: "revenue" }],
                    value: series,
                    activateOnFocus: true,
                  },
                  onEmit: {
                    Selected: ({ value }) =>
                      M.SelectedMetric({ series: value }),
                  },
                  view: (tabs) =>
                    tabs.root(h.div).children(
                      panelHeader(h, {
                        title: dailyChart.title,
                        description:
                          series === "trips"
                            ? "Daily pickup volume"
                            : "Daily fare revenue in USD",
                        actions: [
                          ask(
                            h,
                            (context, question) =>
                              M.RequestedAnalysis({ context, question }),
                            `Ask Genie about ${dailyChart.title.toLowerCase()}`,
                            dailyChartContext(dailyChart.title, data, series),
                            "Explain the pattern in this chart and highlight any unusual days.",
                          ),
                          tabs
                            .list(
                              h.div
                                .class(segmentedControlClasses.group)
                                .attr("aria-label", "Daily chart metric"),
                            )
                            .children(
                              tabs
                                .tab({
                                  element: h.button.class(
                                    segmentedControlClasses.option,
                                  ),
                                  value: "trips",
                                })
                                .children("Trips"),
                              tabs
                                .tab({
                                  element: h.button.class(
                                    segmentedControlClasses.option,
                                  ),
                                  value: "revenue",
                                })
                                .children("Revenue"),
                            ),
                        ],
                      }),
                      tabs.panel({ element: h.div, value: series })?.children(
                        seriesChart(h, daily, {
                          ...dailyChart,
                          width: mobile ? 400 : 700,
                        }),
                      ),
                    ),
                }),
                h.div
                  .class("wb-panel-footer")
                  .children(
                    h.span.children("NYC yellow taxis"),
                    h.span.children(
                      `${daily.length} ${daily.length === 1 ? "day" : "days"} with recorded trips`,
                    ),
                  ),
              ],
              "daily-chart",
            ),
            card(h, [
              panelHeader(h, {
                title: hourlySeries.title,
                description: "Distribution across the day",
                actions: [
                  ask(
                    h,
                    (context, question) =>
                      M.RequestedAnalysis({ context, question }),
                    "Ask Genie about pickup hours",
                    hourlyChartContext(data),
                    "Explain this hourly pickup pattern. Which hours stand out?",
                  ),
                ],
              }),
              seriesChart(h, hourly, hourlySeries),
              h.p
                .class("wb-panel-footer")
                .children(
                  busiestHour
                    ? [
                        h.span.children("Peak hour"),
                        h.strong.children(
                          `${hourlySeries.label(busiestHour)} · ${formatTripCount(busiestHour.trips)}`,
                        ),
                      ]
                    : ["Hours as recorded in the source"],
                ),
            ]),
          ),
          h.div.class("dashboard-grid").children(
            card(
              h,
              [
                panelHeader(h, {
                  title: "Top pickup ZIP codes",
                  description: "Pickup areas ranked by trip volume",
                  actions: [
                    ask(
                      h,
                      (context, question) =>
                        M.RequestedAnalysis({ context, question }),
                      "Ask Genie about top pickup ZIP codes",
                      zonesChartContext(data),
                      "Compare these pickup ZIP codes by trip volume and average fare.",
                    ),
                    h.a
                      .attr(
                        "href",
                        AppRoute.print(AppRoute.Hotspots({ search: filters })),
                      )
                      .class("wb-btn wb-btn-outline")
                      .attr("aria-label", "View pickup map")
                      .children(icon(h, "map"), "Map"),
                  ],
                }),
                recordGrid(h, leadingZones, {
                  caption: "Top pickup ZIP codes",
                  key: (zone) => zone.zip,
                  headers: [
                    "Pickup ZIP",
                    "Trips",
                    "Fare revenue",
                    "Avg. fare",
                    "Explore",
                  ],
                  cells: (zone) => [
                    zone.zip,
                    formatInteger(zone.trips),
                    money(zone.revenue),
                    money(zone.avg_fare, 2),
                    zoneLink(h, filters, zone.zip),
                  ],
                }),
              ],
              "zip-ranking",
            ),
            card(
              h,
              [
                h.h2.children("Pickup concentration"),
                ...(leadingZones.length
                  ? [
                      h.p.class("concentration-value").children(leadingShare),
                      h.div
                        .class("concentration-track")
                        .attr("aria-hidden", "true")
                        .children(h.span.style({ width: leadingShare })),
                    ]
                  : []),
                h.p.children(
                  leadingZones.length
                    ? `${formatInteger(leadingTrips)} of ${formatTripCount(summary.trips)} started in ${leadingZones.length === 1 ? "the leading pickup ZIP code" : `the top ${leadingZones.length} pickup ZIP codes`}.`
                    : "No ranked pickup ZIP codes for this selection.",
                ),
                button(h, {
                  label: h.span
                    .class("inline-flex items-center gap-2")
                    .children("Explore with Genie", icon(h, "arrow-up-right")),
                  onClick: M.RequestedAnalysis({
                    context: zonesChartContext(data),
                    question:
                      "Compare pickup concentration across ZIP codes for this view.",
                  }),
                  variant: "primary",
                }),
              ],
              "insight-card",
            ),
          ),
        ]),
    h.p
      .class("wb-muted text-xs text-right mt-4")
      .children(`Queried ${new Date(queriedAt).toLocaleTimeString()}`),
  ];
}

export const overviewView = (h: H, model: Model, inputs: ViewInputs) => {
  const loadingOverview = () => [loading(h)];
  const loadError = (notice: Parameters<typeof error>[1]) => [
    error(h, notice, M.ClickedRetry()),
  ];
  return h.div.class("contents").children(
    ...AsyncResult.matchWithError(inputs.overview, {
      onInitial: loadingOverview,
      onError: (cause) => loadError(failure(cause)),
      onDefect: () => loadError("Unable to load the trip overview."),
      onSuccess: ({ value, waiting }) =>
        waiting ? loadingOverview() : overviewData(h, model, inputs, value),
    }),
  );
};
