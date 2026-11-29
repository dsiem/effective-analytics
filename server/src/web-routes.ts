import { pagePaths } from "@dsiem/taxi-contracts/page-paths";
import { staticPages } from "@dsiem/workbench-core/static-pages";

export const WebRoutes = staticPages("client/dist", Object.values(pagePaths), [
  "theme-init.js",
]);
