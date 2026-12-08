import { build } from "vite";

await build({
  configFile: false,
  build: {
    cssMinify: false,
    rolldownOptions: {
      input: ["styles.css", "structure.css"],
      output: { assetFileNames: "[name][extname]" },
    },
  },
});
