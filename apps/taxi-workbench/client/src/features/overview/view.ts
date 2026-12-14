import { pendingQuery } from "@effective-analytics/workbench-ui/query-progress";
import { cancelledReport, reportFailure } from "../../ui/report-progress";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { OverviewResult } from "./query";
import type { Filters } from "@effective-analytics/taxi-contracts/filters";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import { Day, Zip } from "@effective-analytics/taxi-contracts/schema";
import {
  metricGrid,
  metricSkeleton,
  chartSkeleton,
  tableSkeleton,
  segmentedControlClasses,
  seriesChart,
} from "@effective-analytics/workbench-ui";
import { recordGrid } from "@effective-analytics/table";
import { ask } from "../../domain/analysis";
import { AppRoute, tripsHref } from "../../app/route";
import { money, formatInteger, formatTripCount } from "../../lib/format";
import type { Notice } from "../../lib/request-state";
import { failure } from "../../lib/command-result";
import { icon } from "@effective-analytics/ui-controls";
import { button, type Child, card, panelHeader } from "../../ui/primitives";
import {
  dailyChartContext,
  hourlyChartContext,
  zonesChartContext,
} from "./context";
import { makeTabs } from "effect/ui/kit";
import { dailySeries, hourlySeries, tripMetrics } from "./report";
import { topZones, Series, type Model } from "./model";
import type { Html } from "effect/ui/html";
import { Message as M } from "./messages";

const MetricTabs = makeTabs({ value: Series });
type H = Html.H<M>;

const isDay = Schema.is(Day);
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
  const hourChart = hourlySeries(series);
  const selected = daily.find((row) => row.day === model.day && isDay(row.day));
  const measure = series === "trips" ? "trip volume" : "fare revenue";
  const busiestHour = hourly.reduce<(typeof hourly)[number] | undefined>(
    (peak, row) => (!peak || row[series] > peak[series] ? row : peak),
    undefined,
  );
  const leadingZones = topZones(zones, series);
  const leadingTotal = leadingZones.reduce(
    (sum, zone) => sum + zone[series],
    0,
  );
  const total = summary[series];
  const area =
    leadingZones.length === 1
      ? "the leading pickup ZIP code"
      : `the top ${leadingZones.length} pickup ZIP codes`;
  const leadingShare = new Intl.NumberFormat("en-US", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(leadingTotal / (total || 1));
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
                            dailyChartContext(
                              dailyChart.title,
                              data,
                              series,
                              model.day,
                            ),
                            selected
                              ? `Compare ${measure} on ${selected.day} with the other recorded days in this chart.`
                              : "Explain the pattern in this chart and highlight any unusual days.",
                          ),
                          tabs
                            .list(
                              h.div
                                .class(segmentedControlClasses.group)
                                .attr("aria-label", "Overview metric"),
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
                          action: (row) =>
                            isDay(row.day)
                              ? {
                                  key: row.day,
                                  pressed: selected?.day === row.day,
                                  label: `${row.day} · ${formatTripCount(row.trips)} · ${money(row.revenue, 2)}`,
                                  message: M.SelectedDay({ day: row.day }),
                                }
                              : undefined,
                          width: mobile ? 400 : 700,
                        }),
                      ),
                    ),
                }),
                h.div.class("wb-panel-footer").children(
                  selected
                    ? h.a
                        .class("underline font-medium text-sm")
                        .attr(
                          "href",
                          tripsHref({
                            ...filters,
                            from: selected.day,
                            to: selected.day,
                          }),
                        )
                        .children(
                          `View ${formatTripCount(selected.trips)} on ${selected.day} ↗`,
                        )
                    : h.span.children("Select a day to explore trips"),
                  h.span.children(
                    `${daily.length} ${daily.length === 1 ? "day" : "days"} with recorded trips`,
                  ),
                ),
              ],
              "daily-chart",
            ),
            card(h, [
              panelHeader(h, {
                title: hourChart.title,
                description: "Distribution across the day",
                actions: [
                  ask(
                    h,
                    (context, question) =>
                      M.RequestedAnalysis({ context, question }),
                    "Ask Genie about pickup hours",
                    hourlyChartContext(data, series),
                    `Explain hourly ${measure}. Which hours stand out?`,
                  ),
                ],
              }),
              seriesChart(h, hourly, hourChart),
              h.p
                .class("wb-panel-footer")
                .children(
                  busiestHour
                    ? [
                        h.span.children("Peak hour"),
                        h.strong.children(
                          `${hourChart.label(busiestHour)} · ${series === "trips" ? formatTripCount(busiestHour.trips) : money(busiestHour.revenue, 2)}`,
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
                  description: `Pickup areas ranked by ${measure}`,
                  actions: [
                    ask(
                      h,
                      (context, question) =>
                        M.RequestedAnalysis({ context, question }),
                      "Ask Genie about top pickup ZIP codes",
                      zonesChartContext(data, series),
                      `Compare these pickup ZIP codes by ${measure} and average fare.`,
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
                h.h2.children(
                  series === "trips"
                    ? "Pickup concentration"
                    : "Revenue concentration",
                ),
                ...(leadingZones.length &&
                total > 0 &&
                leadingTotal >= 0 &&
                leadingTotal <= total + 1e-6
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
                    ? series === "trips"
                      ? `${formatInteger(leadingTotal)} of ${formatTripCount(total)} started in ${area}.`
                      : `Trips from ${area} generated ${money(leadingTotal, 2)} in fares. Total fare revenue was ${money(total, 2)}.`
                    : "No ranked pickup ZIP codes for this selection.",
                ),
                button(h, {
                  label: h.span
                    .class("inline-flex items-center gap-2")
                    .children("Explore with Genie", icon(h, "arrow-up-right")),
                  onClick: M.RequestedAnalysis({
                    context: zonesChartContext(data, series),
                    question: `Compare the concentration of ${measure} across pickup ZIP codes for this view.`,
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
  if (model.cancelled) return cancelledReport(h, M.ClickedRetry());
  const loadingOverview = () => [
    h.div
      .attr("aria-busy", "true")
      .attr("aria-label", "Trip overview")
      .children(
        h.div
          .class("wb-metrics")
          .children(
            tripMetrics(h).map(({ label }) => metricSkeleton(h, label)),
          ),
        h.div
          .class("dashboard-grid")
          .children(
            chartSkeleton(h, dailySeries(model.series).title),
            chartSkeleton(h, hourlySeries(model.series).title),
          ),
        h.div
          .class("dashboard-grid")
          .children(
            card(
              h,
              [
                panelHeader(h, { title: "Top pickup ZIP codes" }),
                tableSkeleton(
                  h,
                  ["Pickup ZIP", "Trips", "Fare revenue", "Avg. fare"],
                  5,
                ),
              ],
              "min-w-0",
            ),
            card(
              h,
              [
                h.h2.children(
                  model.series === "trips"
                    ? "Pickup concentration"
                    : "Revenue concentration",
                ),
                h.div.class("wb-skeleton mt-6"),
              ],
              "insight-card",
            ),
          ),
      ),
    pendingQuery(
      h,
      "trip overview",
      JSON.stringify(inputs.filters),
      M.Cancel(),
    ),
  ];
  const loadError = (notice: Notice) => [
    reportFailure(h, "Trip overview", notice, M.ClickedRetry()),
  ];
  return h.div.class("contents").children(
    ...AsyncResult.matchWithError(inputs.overview, {
      onInitial: loadingOverview,
      onError: (cause, { waiting }) =>
        waiting ? loadingOverview() : loadError(failure(cause)),
      onDefect: () => loadError("Unable to load the trip overview."),
      onSuccess: ({ value, waiting }) =>
        waiting ? loadingOverview() : overviewData(h, model, inputs, value),
    }),
  );
};
