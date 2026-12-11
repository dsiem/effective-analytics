import { pagePaths } from "@effective-analytics/taxi-contracts/page-paths";
import { Schema } from "effect";
import * as Layout from "@effective-analytics/workbench-ui/frame-layout";
import * as Theme from "@effective-analytics/workbench-ui/frame-theme";
import * as SavedViews from "../features/saved-views/model";
import { AppRoute } from "./route";

export const Model = Schema.Struct({
  savedViews: SavedViews.Model,
  route: AppRoute,
  filterVisit: Schema.Int,
  runAccessVisit: Schema.Int,
  layout: Layout.Model,
  theme: Theme.Model,
});
export type Model = typeof Model.Type;

export const navigation = [
  {
    page: "Overview",
    path: pagePaths.Overview,
    label: "Overview",
    icon: "layout-dashboard",
    group: "Data",
  },
  {
    page: "Trips",
    path: pagePaths.Trips,
    label: "Records",
    icon: "table-2",
    group: "Data",
  },
  {
    page: "Patterns",
    path: pagePaths.Patterns,
    label: "Patterns",
    icon: "layers",
    group: "Data",
  },
  {
    page: "TripMap",
    path: pagePaths.TripMap,
    label: "GPS hotspots",
    icon: "map",
    group: "Maps",
  },
  {
    page: "TaxiAtlas",
    path: pagePaths.TaxiAtlas,
    label: "Taxi atlas",
    icon: "route",
    group: "Maps",
  },
  {
    page: "AnalysisRuns",
    path: pagePaths.AnalysisRuns,
    label: "Analysis runs",
    icon: "activity",
    group: "Jobs",
  },
] as const;
