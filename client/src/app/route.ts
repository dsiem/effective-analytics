import { Route, Router, Command } from "@effect/ui";
import { Effect, Schema, Struct } from "effect";
import { JobRunIdFromString } from "@dsiem/taxi-contracts/analysis-runs";
import { Filters } from "@dsiem/taxi-contracts/filters";
import { pagePaths } from "@dsiem/taxi-contracts/page-paths";
import { TripSort } from "@dsiem/taxi-contracts/trips";

const field = Schema.optionalKey(
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
// Validate the filter set together. A reversed date range or invalid ZIP
// must reach the correction form before the app issues a warehouse query.
const search = { from: field, to: field, zip: field };
export const AppRoute = Route.union({
  Overview: Route.make(pagePaths.Overview, { search }),
  Trips: Route.make(pagePaths.Trips, {
    search: {
      ...search,
      sort: TripSort.pipe(
        Schema.withDecodingDefaultKey(Effect.succeed("newest" as const)),
      ),
    },
  }),
  TripMap: Route.make(pagePaths.TripMap, { search }),
  AnalysisRuns: Route.make(pagePaths.AnalysisRuns, {
    search: { ...search, run: Schema.optionalKey(JobRunIdFromString) },
  }),
  Genie: Route.make(pagePaths.Genie, { search }),
  NotFound: Route.make("/*"),
});
export type AppRoute = typeof AppRoute.Type;
export const showsExplore = (route: AppRoute) =>
  route._tag !== "AnalysisRuns" && route._tag !== "Genie";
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
  keepSort: boolean,
) => {
  if (route._tag === "Trips" && keepSort)
    return AppRoute.Trips({ search: { ...filters, sort: route.search.sort } });
  return scopedRoute(
    route._tag === "NotFound" ? "Overview" : route._tag,
    filters,
  );
};
export const goTo = (route: AppRoute) =>
  Router.push(AppRoute, route).pipe(Command.asNoop);
