import { AsyncResult } from "effect/reactivity";
import type { OverviewResult } from "./query";
import type { Filters } from "@dsiem/taxi-contracts/filters";
import type { Overview } from "@dsiem/taxi-contracts/overview";
import { metricGrid, recordTable, seriesChart } from "@dsiem/workbench-ui";
import { ask } from "../../domain/analysis";
import { AppRoute } from "../../app/route";
import { money, formatInteger } from "../../lib/format";
import { icon } from "../../ui/icons";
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
import { makeTabs } from "@effect/ui-kit";
import { dailySeries, hourlySeries, tripMetrics } from "./report";
import { Series, type Model } from "./model";
import type { Html } from "@effect/ui/html";
import { Message as M } from "./messages";

const MetricTabs = makeTabs({ value: Series });
type H = Html.H<M>;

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
            "p-10 text-center muted",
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
                    tabs.root(h.div.attr("data-slot", "tabs")).children(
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
                                .class("tabs")
                                .attr("aria-label", "Daily chart metric"),
                            )
                            .children(
                              tabs
                                .tab({
                                  element: h.button.class("tab"),
                                  value: "trips",
                                })
                                .children("Trips"),
                              tabs
                                .tab({
                                  element: h.button.class("tab"),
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
                  .class("panel-footer")
                  .children(
                    h.span.children("NYC yellow taxis"),
                    h.span.children(`${daily.length} days with recorded trips`),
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
                .class("panel-footer")
                .children(
                  busiestHour
                    ? [
                        h.span.children("Peak hour"),
                        h.strong.children(
                          `${hourlySeries.label(busiestHour)} · ${formatInteger(busiestHour.trips)} trips`,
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
                        AppRoute.print(AppRoute.TripMap({ search: filters })),
                      )
                      .class("btn btn-small")
                      .attr("aria-label", "View pickup map")
                      .children(icon(h, "map"), "Map"),
                  ],
                }),
                recordTable(h, leadingZones, {
                  caption: "Top pickup ZIP codes",
                  key: (zone) => zone.zip,
                  columns: [
                    { header: "Pickup ZIP", cell: (zone) => zone.zip },
                    {
                      header: "Trips",
                      cell: (zone) =>
                        h.span.class("ranked-volume").children(
                          h.span.children(formatInteger(zone.trips)),
                          h.span
                            .class("ranked-track")
                            .attr("aria-hidden", "true")
                            .children(
                              h.span.style({
                                width: `${(100 * zone.trips) / (leadingZones[0]?.trips || 1)}%`,
                              }),
                            ),
                        ),
                    },
                    {
                      header: "Fare revenue",
                      cell: (zone) => money(zone.revenue),
                    },
                    {
                      header: "Avg. fare",
                      cell: (zone) => money(zone.avg_fare, 2),
                    },
                    {
                      header: "Explore",
                      cell: (zone) =>
                        h.a
                          .attr(
                            "href",
                            AppRoute.print(
                              AppRoute.Trips({
                                search: { ...filters, zip: zone.zip },
                              }),
                            ),
                          )
                          .attr("aria-label", `View trips in ${zone.zip}`)
                          .class("btn btn-ghost btn-icon")
                          .children(icon(h, "arrow-up-right")),
                    },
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
                    ? `${formatInteger(leadingTrips)} of ${formatInteger(summary.trips)} trips started in ${leadingZones.length === 1 ? "the leading pickup ZIP code" : `the top ${leadingZones.length} pickup ZIP codes`}.`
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
      .class("muted text-xs text-right mt-4")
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
      onError: loadError,
      onDefect: () => loadError("Unable to load the trip overview."),
      onSuccess: ({ value, waiting }) =>
        waiting ? loadingOverview() : overviewData(h, model, inputs, value),
    }),
  );
};
