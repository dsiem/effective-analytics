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
      [
        "Incident Workbench",
        () => page.getByRole("heading", { name: "Incident overview" }),
      ],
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
      if (name === "Incident Workbench") {
        await page.getByRole("link", { name: "Inbox", exact: true }).click();
        await page.getByRole("button", { name: "Report incident" }).click();
        await page
          .getByLabel("Description")
          .fill("Static demo persistence check");
        await page.getByRole("button", { name: "Create incident" }).click();
        const report = page.getByRole("table").getByRole("link", {
          name: "Static demo persistence check",
          exact: true,
        });
        await expect(report).toBeVisible();
        await page.reload();
        await expect(report).toBeVisible();
        await page
          .getByRole("row")
          .filter({ hasText: "INC-1113" })
          .getByRole("link", { name: "Request latency spike" })
          .click();
        await expect(
          page.getByLabel("Shared timeline").locator("path.tr-line:visible"),
        ).toHaveCount(4);
        await page.getByRole("button", { name: "Pin readings" }).click();
        await page.getByRole("button", { name: "Evidence · 1" }).click();
        await page.reload();
        await expect(
          page.getByRole("button", { name: "Revisit" }),
        ).toBeVisible();
        await page.getByText("Data sources", { exact: true }).click();
        await page
          .getByRole("link", { name: "Submitted observations" })
          .click();
        await expect(
          page.getByRole("table", { name: "Telemetry events" }),
        ).toContainText("collector v2", { timeout: 15000 });
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
