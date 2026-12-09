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
    name: "Breadcrumb",
  });
  await expect(context.getByRole("listitem")).toHaveText([
    "Incidents",
    "Inbox",
    "INC-1113",
  ]);
  const timeline = page.getByRole("region", { name: "Shared timeline" });
  const position = () =>
    timeline.evaluate((node) => node.getBoundingClientRect().top + scrollY);
  const original = await position();
  const related = page.getByRole("button", { name: /^Related incidents \d+$/ });
  await related.press("Enter");
  const inspector = page.getByRole("dialog", { name: "Investigation context" });
  await expect(inspector).toBeVisible();
  expect(await position()).toBe(original);
  const preview = inspector.getByRole("button", { name: "Preview INC-1112" });
  await preview.click();
  const inspected = inspector.getByRole("heading", {
    name: /INC-1112.*High CPU/,
  });
  await expect(inspected).toBeFocused();
  await expect(page).toHaveURL(/incident=INC-1113/);
  await inspector.getByRole("button", { name: "Back to matches" }).click();
  await expect(preview).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(related).toBeFocused();
  await expect(inspector).toBeHidden();
  await related.press("Enter");
  await inspector.getByRole("link", { name: match }).click();
  await expect(
    page.getByRole("heading", { name: "High CPU utilization" }),
  ).toBeVisible();
  await expect(context.getByRole("listitem").last()).toHaveText("INC-1112");
  await context.getByRole("link", { name: "Inbox", exact: true }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe(queue);
});
