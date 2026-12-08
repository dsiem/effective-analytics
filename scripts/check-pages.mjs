import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

const server = await preview({
  base: "/effective-analytics/",
  build: { outDir: "dist/pages" },
  preview: { host: "127.0.0.1", port: 0 },
});
try {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
  });
  try {
    const page = await browser.newPage();
    for (const [name, content] of [
      ["Query playground", () => page.locator("tbody tr").first()],
      [
        "Table playground",
        () => page.getByText("Market", { exact: true }).first(),
      ],
      [
        "NYC Taxi Workbench",
        () => page.getByText("Average fare", { exact: true }).first(),
      ],
    ]) {
      await page.goto(server.resolvedUrls.local[0]);
      await page.getByRole("link", { name }).click();
      await expect(content()).toBeVisible({ timeout: 15000 });
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
