import { expect, test } from "@playwright/test";

test("follow a version match outside the filtered queue and return to it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const queue = "#inbox?status=Open&q=INC-1113";
  await page.goto("/" + queue);
  const match = /INC-1112 .*Same version 4\.8\.2 .*9 min earlier/;
  await expect(page.getByRole("link", { name: match })).toBeVisible();
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link")
    .click();
  const context = page.getByRole("navigation", {
    name: "Investigation context",
  });
  await context.getByText("Related incidents", { exact: true }).click();
  await context.getByRole("link", { name: match }).click();
  await expect(
    page.getByRole("heading", { name: "High CPU utilization" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to inbox" }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe(queue);
});
