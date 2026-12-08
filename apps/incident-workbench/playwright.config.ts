import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const baseURL = "http://127.0.0.1:4187";
export default defineConfig({
  testMatch: "*.spec.ts",
  workers: 1,
  use: { baseURL },
  webServer: {
    command: "vite --host 127.0.0.1 --port 4187 --strictPort",
    url: baseURL,
    env: {
      INCIDENT_FILE: join(tmpdir(), ".incidents-" + randomUUID() + ".json"),
    },
  },
});
