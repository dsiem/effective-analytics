import { pagePaths } from "@dsiem/taxi-contracts/page-paths";
import * as StaticPages from "@dsiem/workbench-core/static-pages";

export const WebRoutes = StaticPages.layer(
  "client/dist",
  [...Object.values(pagePaths), "/tickets"],
  ["theme-init.js"],
);
