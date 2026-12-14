import { build } from "vite";

await build({
  configFile: false,
  build: {
    // CSS and tsc share dist. A second build must not remove JS while an app packs it.
    emptyOutDir: false,
    cssMinify: false,
    rolldownOptions: {
      input: ["styles.css", "structure.css"],
      output: { assetFileNames: "[name][extname]" },
    },
  },
});
