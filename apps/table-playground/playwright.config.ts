import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4183";
export default defineConfig({
  use: { baseURL },
  webServer: {
    command: "vite --host 127.0.0.1 --port 4183 --strictPort",
    url: baseURL,
  },
});
