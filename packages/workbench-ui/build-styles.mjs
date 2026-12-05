import { build } from "vite";

await build({
  configFile: false,
  build: {
    emptyOutDir: false,
    cssMinify: false,
    rolldownOptions: {
      input: "styles.css",
      output: { assetFileNames: "[name][extname]" },
    },
  },
});
