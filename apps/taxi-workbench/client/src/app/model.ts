import { Schema } from "effect";
import * as Layout from "@effective-analytics/workbench-ui/frame-layout";
import * as Theme from "@effective-analytics/workbench-ui/frame-theme";
import * as SavedFilters from "../features/saved-filters/model";
import { AppRoute } from "./route";

export const Model = Schema.Struct({
  savedFilters: SavedFilters.Model,
  route: AppRoute,
  filterVisit: Schema.Int,
  runAccessVisit: Schema.Int,
  layout: Layout.Model,
  theme: Theme.Model,
});
export type Model = typeof Model.Type;

export const navigation = [
  {
    id: "data",
    label: "Data",
    links: [
      { page: "Overview", label: "Overview", icon: "layout-dashboard" },
      { page: "Trips", label: "Records", icon: "table-2" },
      { page: "Patterns", label: "Patterns", icon: "layers" },
    ],
  },
  {
    id: "maps",
    label: "Maps",
    links: [
      { page: "Hotspots", label: "Hotspots", icon: "map" },
      { page: "Atlas", label: "Atlas", icon: "route" },
    ],
  },
  {
    id: "jobs",
    label: "Jobs",
    links: [{ page: "AnalysisRuns", label: "Analysis runs", icon: "activity" }],
  },
] as const;
