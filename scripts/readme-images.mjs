import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

const server = await preview({
  build: { outDir: "dist/pages" },
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    baseURL: server.resolvedUrls.local[0],
    viewport: { width: 1320, height: 890 },
    colorScheme: "light",
    timezoneId: "America/New_York",
    deviceScaleFactor: 1.5,
  });

  await page.goto("/query/#breakdowns");
  await expect(
    page.getByText("Orders by channel", { exact: true }),
  ).toBeVisible();
  await page.locator("#inspector summary").click();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: ".github/assets/query-breakdowns.png",
    animations: "disabled",
  });

  await page.setViewportSize({ width: 1440, height: 1220 });
  await page.goto("/taxi/");
  await page.getByRole("button", { name: "Dismiss demo notice" }).click();

  await page.getByRole("tab", { name: "Revenue" }).click();
  await page
    .getByRole("heading", { name: "Fare revenue by pickup date" })
    .waitFor();
  await page
    .getByRole("heading", { name: "Trip overview" })
    .scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: ".github/assets/taxi-overview.png",
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1160, height: 1000 });
  await page.goto("/table/");
  await page.getByRole("button", { name: "Sort by Energy (kWh)" }).click();
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await page.getByPlaceholder("Value", { exact: true }).fill("90");
  await page.getByRole("button", { name: "Apply filter" }).click();
  const cell = (name) => page.getByRole("cell", { name, exact: true });
  await cell("136").hover();
  await page.mouse.down();
  await cell("92").hover();
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await expect(
    page.getByRole("group", { name: "Cell selection" }),
  ).toContainText("115.4");
  await page.locator("#table").screenshot({
    path: ".github/assets/solar-table.png",
    animations: "disabled",
  });
} finally {
  await browser.close();
  await server.close();
}
