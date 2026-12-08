import { expect, test } from "@playwright/test";

test("follow a version match outside the filtered queue and return to it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const queue = "#inbox?status=Open&q=INC-1113";
  await page.goto("/" + queue);
  const match = /INC-1112 .*Same version 4\.8\.2 .*9 min earlier/;
  const sidebar = page.getByRole("complementary", { name: "Incident details" });
  const sidebarRelated = sidebar.getByText("Related incidents", {
    exact: true,
  });
  const sidebarMatch = sidebar.getByRole("link", { name: match });
  await expect(sidebarMatch).toBeHidden();
  await sidebarRelated.press("Enter");
  await expect(sidebarMatch).toBeVisible();
  await sidebarMatch.hover();
  await expect(sidebarMatch).toHaveCSS("text-decoration-line", "none");
  await sidebarRelated.press("Enter");
  await expect(sidebarMatch).toBeHidden();
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link")
    .click();
  const context = page.getByRole("navigation", {
    name: "Investigation context",
  });
  await expect(context.getByRole("link", { name: "Back to inbox" })).toHaveText(
    "Inbox",
  );
  await expect(context.getByText("INC-1113", { exact: true })).toBeVisible();
  const related = page.locator("details").filter({
    has: page.getByText("Related incidents", { exact: true }),
  });
  await related.getByText("Related incidents", { exact: true }).press("Enter");
  await related.getByRole("link", { name: match }).click();
  await expect(
    page.getByRole("heading", { name: "High CPU utilization" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to inbox" }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe(queue);
});
