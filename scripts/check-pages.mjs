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
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByRole("link", { name: "Coffee Shop" }).click();
    await expect(
      page.getByRole("heading", { name: "Daily sales" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Latte €36.00" }).click();
    await expect(page.getByText("Latte · 8 orders · €36.00")).toBeVisible();
    await page.getByRole("link", { name: "Sun", exact: true }).click();
    await expect(page.getByText("Latte · 9 orders · €40.50")).toBeVisible();
    await page.getByRole("link", { name: "Examples", exact: true }).click();
    await expect(page).toHaveURL(server.resolvedUrls.local[0]);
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
      if (name === "NYC Taxi Workbench") {
        // Follow the average fare in the taxi README to its two source records.
        await page.goto(
          new URL("#/?from=2016-01-04&to=2016-01-04&zip=10001", page.url())
            .href,
        );
        await expect(
          page.getByText("$7.50", { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Saved filters", exact: true }),
        ).toBeVisible();
        await expect(page.getByText("1 day with recorded trips")).toBeVisible();
        await expect(page.getByText(/· 1 trip$/)).toBeVisible();
        await page.getByRole("link", { name: "Records", exact: true }).click();
        const table = page.getByRole("table", { name: "Matching trips" });
        await expect(table.getByRole("row")).toHaveCount(3);
        for (const fare of ["$7.00", "$8.00"]) {
          await expect(table.getByText(fare, { exact: true })).toBeVisible();
        }
      }
      if (name.endsWith("playground")) {
        await page.getByRole("link", { name: "Examples", exact: true }).click();
        await expect(page).toHaveURL(server.resolvedUrls.local[0]);
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
