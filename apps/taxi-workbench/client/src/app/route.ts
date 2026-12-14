import { Route, Router, Command } from "effect/ui";
import { Effect, Schema, Struct } from "effect";
import {
  JobRunIdFromString,
  type JobRunId,
} from "@effective-analytics/databricks-jobs/contracts";
import { Filters } from "@effective-analytics/taxi-contracts/filters";
import { pagePaths } from "@effective-analytics/taxi-contracts/page-paths";
import {
  type TripRefinement,
  TripRefinementText,
  TripSort,
} from "@effective-analytics/taxi-contracts/trips";
import { Settings as PatternSettings } from "../features/patterns/model";

const searchValue = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
const field = Schema.optionalKey(searchValue);
const analysisRunLink = Schema.Union([JobRunIdFromString, searchValue]);
// Validate the filter set together. A reversed date range or invalid ZIP
// must reach the correction form before the app issues a warehouse query.
const search = { from: field, to: field, zip: field };
export const AppRoute = Route.union({
  Overview: Route.make(pagePaths.Overview, { search }),
  Patterns: Route.make(pagePaths.Patterns, {
    search: { ...search, ...PatternSettings.fields },
  }),
  Trips: Route.make(pagePaths.Trips, {
    search: {
      ...search,
      sort: TripSort.pipe(
        Schema.withDecodingDefaultKey(Effect.succeed("newest" as const)),
      ),
      refine: field,
      preview: field,
    },
  }),
  Atlas: Route.make(pagePaths.Atlas, { search }),
  Hotspots: Route.make(pagePaths.Hotspots, { search }),
  AnalysisRuns: Route.make(pagePaths.AnalysisRuns, {
    search: { ...search, run: Schema.optionalKey(analysisRunLink) },
  }),
  NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;

/** Drill into the matching trips before the warehouse applies the preview limit. */
export function tripsHref(filters: Filters, rules?: TripRefinement) {
  const refine =
    rules && (rules.filters.length || rules.sorts.length)
      ? JSON.stringify(rules)
      : undefined;
  return AppRoute.print(
    AppRoute.Trips({
      search: refine ? { ...filters, refine } : filters,
    }),
  );
}

const readTable = Schema.decodeUnknownOption(
  Schema.Struct({
    refine: Schema.optionalKey(TripRefinementText),
    preview: Schema.optionalKey(TripRefinementText),
  }),
);
export function tripSettings(route: Extract<AppRoute, { _tag: "Trips" }>) {
  const { refine } = route.search;
  return readTable(refine === undefined ? route.search : { refine });
}
type AnalysisRoute = Extract<AppRoute, { _tag: "AnalysisRuns" }>;
export type AnalysisScreen = JobRunId | "history" | "invalid";

export function analysisScreen(route: AnalysisRoute): AnalysisScreen {
  const { run } = route.search;
  if (run === undefined) return "history";
  return typeof run === "number" ? run : "invalid";
}

export function nextRunAccessVisit(
  visit: number,
  previous: AppRoute,
  next: AppRoute,
): number {
  if (next._tag !== "AnalysisRuns") return visit;
  const screen = analysisScreen(next);
  if (typeof screen !== "number") return visit;
  if (previous._tag === "AnalysisRuns" && analysisScreen(previous) === screen)
    return visit;
  return visit + 1;
}

export const showsExplore = (route: AppRoute) =>
  route._tag !== "AnalysisRuns" && route._tag !== "Atlas";
export const scopeSearch = (route: AppRoute) =>
  route._tag === "NotFound"
    ? {}
    : Struct.pick(route.search, ["from", "to", "zip"]);
export const appliedFilters = (route: AppRoute) =>
  Schema.decodeUnknownOption(Filters)(route.search);
export const routeQuery = (route: AppRoute) =>
  AppRoute.print(route).split("?")[1] ?? "";
export function scopedRoute(
  path: keyof typeof pagePaths,
  search: ReturnType<typeof scopeSearch>,
): AppRoute {
  return AppRoute[path]({ search });
}
export const restoreScope = (
  route: AppRoute,
  filters: Filters,
  keepPageSettings: boolean,
) => {
  if (route._tag === "Patterns" && keepPageSettings)
    return AppRoute.Patterns({
      search: {
        ...filters,
        ...Struct.pick(route.search, Struct.keys(PatternSettings.fields)),
      },
    });
  if (route._tag === "Trips" && keepPageSettings)
    return AppRoute.Trips({
      search: {
        ...filters,
        ...Struct.pick(route.search, ["sort", "refine", "preview"]),
      },
    });
  return scopedRoute(
    route._tag === "NotFound" ? "Overview" : route._tag,
    filters,
  );
};
export const goTo = (route: AppRoute) =>
  Router.push(AppRoute, route).pipe(Command.asNoop);
