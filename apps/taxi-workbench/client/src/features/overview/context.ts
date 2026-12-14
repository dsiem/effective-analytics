import { AsyncResult } from "effect/reactivity";
import type { OverviewResult } from "./query";
import { recentRowsSnapshot } from "@effective-analytics/databricks-genie";
import {
  genieContextDataLimit,
  type GenieContext,
} from "@effective-analytics/taxi-contracts/genie";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import { topZones, type Model } from "./model";

function snapshot(
  title: string,
  overview: Overview,
  data: string | undefined,
): GenieContext {
  return {
    page: "overview",
    title,
    data:
      data !== undefined && data.length <= genieContextDataLimit
        ? data
        : JSON.stringify({
            scope: "summary-only",
            summary: overview.summary,
            recordedDays: overview.daily.length,
          }),
  };
}

function dailySnapshot(
  title: string,
  overview: Overview,
  metric: Model["series"],
  source: "chart" | "page",
  day: Model["day"],
): GenieContext {
  const rows = overview.daily;
  const details = {
    selectedDay: rows.find((row) => row.day === day) ?? null,
    ...(source === "chart"
      ? { metric }
      : {
          summary: overview.summary,
          metric,
          hourly: overview.hourly,
          topPickupZIPs: topZones(overview.zones, metric),
        }),
    queriedAt: overview.queriedAt,
    dailyCoverage: {
      recordedDays: rows.length,
      from: rows[0]?.day ?? null,
      to: rows.at(-1)?.day ?? null,
      included: "Most recent recorded days in chronological order",
    },
  };
  return snapshot(
    title,
    overview,
    recentRowsSnapshot({
      fields: details,
      rowsKey: "daily",
      rows,
      maxLength: genieContextDataLimit,
    }),
  );
}

export const dailyChartContext = (
  title: string,
  overview: Overview,
  metric: Model["series"],
  day: Model["day"] = null,
) => dailySnapshot(title, overview, metric, "chart", day);

export const hourlyChartContext = (
  overview: Overview,
  metric: Model["series"],
) =>
  snapshot(
    metric === "trips" ? "Trips by pickup hour" : "Fare revenue by pickup hour",
    overview,
    JSON.stringify({
      metric,
      hourly: overview.hourly,
      queriedAt: overview.queriedAt,
    }),
  );

export const zonesChartContext = (
  overview: Overview,
  metric: Model["series"],
) =>
  snapshot(
    "Top pickup ZIP codes",
    overview,
    JSON.stringify({
      metric,
      totalRevenue: overview.summary.revenue,
      totalTrips: overview.summary.trips,
      topPickupZIPs: topZones(overview.zones, metric),
      queriedAt: overview.queriedAt,
    }),
  );

export function overviewContext(
  model: Model,
  overview: OverviewResult,
): GenieContext {
  return AsyncResult.isSuccess(overview) && !overview.waiting
    ? dailySnapshot(
        "Trip overview",
        overview.value,
        model.series,
        "page",
        model.day,
      )
    : { page: "overview", title: "Trip overview" };
}
