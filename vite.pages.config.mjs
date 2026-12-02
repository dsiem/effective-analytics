import { defineConfig, mergeConfig } from "vite";
import appConfig from "./vite.config.ts";

export default defineConfig(
  mergeConfig(appConfig, {
    root: "client/demo",
    publicDir: "../public",
    base: "./",
    build: { outDir: "../../dist/pages" },
  }),
);
