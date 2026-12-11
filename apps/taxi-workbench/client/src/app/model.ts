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
    label: "Trip overview",
    icon: "layout-dashboard",
  },
  {
    page: "Trips",
    path: pagePaths.Trips,
    label: "Trip explorer",
    icon: "table-2",
  },
  {
    page: "Patterns",
    path: pagePaths.Patterns,
    label: "Trip patterns",
    icon: "layers",
  },
  { page: "TripMap", path: pagePaths.TripMap, label: "Trip map", icon: "map" },
  {
    page: "AnalysisRuns",
    path: pagePaths.AnalysisRuns,
    label: "Analysis runs",
    icon: "activity",
  },
] as const;
