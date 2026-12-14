import { pageWindow } from "@effective-analytics/workbench-core/contracts";

// Each SQL function fetches the extra row its matching decoder needs.
export const commentPage = pageWindow(25);
export const filterPage = pageWindow(24);
