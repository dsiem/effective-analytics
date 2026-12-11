import { pagePaths } from "@effective-analytics/taxi-contracts/page-paths";
import * as StaticPages from "@effective-analytics/workbench-core/static-pages";

export const WebRoutes = StaticPages.layer(
  "client/dist",
  Object.values(pagePaths),
  ["theme-init.js"],
);
