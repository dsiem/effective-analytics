import { expect, test } from "@playwright/test";

for (const outcome of ["success", "conflict"]) {
  test(`returning during a status change loads the latest version and keeps search focused on ${outcome}`, async ({
    page,
  }) => {
    let ticket = {
      id: 1,
      version: 1,
      updated: Date.now(),
      title: "Check invoice",
      description: "",
      category: "Finance",
      priority: "High",
      status: "Open",
    };
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/tickets", async (route) => {
      if (route.request().method() === "PUT") {
        await pending;
        if (outcome === "conflict") {
          ticket = { ...ticket, status: "In progress", version: 2 };
          await route.fulfill({ status: 409, json: { reason: "conflict" } });
        } else {
          ticket = { ...ticket, status: "Waiting", version: 2 };
          await route.fulfill({ json: ticket });
        }
      } else {
        await route.fulfill({ json: { local: false, tickets: [ticket] } });
      }
    });
    await page.goto("/tickets");
    const status = page.getByLabel("Status for T-1");
    const saving = page.waitForRequest((r) => r.method() === "PUT");
    await status.selectOption("Waiting");
    expect((await saving).postDataJSON()).toMatchObject({
      status: "Waiting",
      version: 1,
    });
    await page.getByRole("link", { name: "Trip overview" }).click();
    await expect(status).toHaveCount(0);
    await page.getByRole("link", { name: "Ticket triage" }).click();
    const search = page.getByLabel("Search tickets");
    await search.focus();
    release();
    await expect(status).toHaveValue(
      outcome === "conflict" ? "In progress" : "Waiting",
    );
    if (outcome === "conflict")
      await expect(
        page.getByText(/This ticket changed elsewhere/),
      ).toBeVisible();
    await expect(search).toBeFocused();
  });
}

test("moving the last ticket out of a category clears only that filter", async ({
  page,
}) => {
  await page.goto("/tickets");
  await page.getByText("Try sample tickets").click();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  const category = page.getByLabel("Category", { exact: true });
  const priority = page.getByRole("combobox", {
    name: "Priority",
    exact: true,
  });
  await category.selectOption("Documentation");
  await priority.selectOption("Medium");
  await page.getByText("Update the onboarding guide").click();
  const editor = page.getByRole("dialog");
  await editor.getByPlaceholder("Choose or type a category").fill("Billing");
  await editor.getByText("Save changes").click();
  await expect(editor).toBeHidden();
  await expect(category).toHaveValue("Documentation");
  await priority.selectOption("Low");
  await page.getByText("Document billing permissions").click();
  await editor.getByPlaceholder("Choose or type a category").fill("Billing");
  await editor.getByText("Save changes").click();
  await expect(editor).toBeHidden();
  await expect(category).toHaveValue("");
  await expect(priority).toHaveValue("Low");
  await expect(page.getByText("Document billing permissions")).toBeVisible();
});

test("use the shared sidebar to create, change status, close and reopen a persistent ticket", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Ticket triage" }).click();
  await expect(page).toHaveURL("/tickets");
  await expect(
    page.getByRole("link", { name: "Ticket triage" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Trip overview" })).toBeVisible();
  await expect(page.getByText("This browser only")).toBeVisible();
  await page.keyboard.press("n");
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Title").fill("Review the invoice");
  await editor.getByLabel("Description").fill("Confirm April totals");
  await editor.getByPlaceholder("Choose or type a category").fill("Finance");
  await editor.getByLabel("Priority").selectOption("High");
  await editor.getByText("Create ticket").click();
  const status = page.getByLabel("Status for T-1");
  await status.selectOption("In progress");
  await expect(page.getByRole("status")).toContainText("In progress");
  await page.reload();
  await expect(status).toHaveValue("In progress");
  await page.getByText("Review the invoice").click();
  await expect(editor.getByLabel("Description")).toHaveValue(
    "Confirm April totals",
  );
  await editor.getByLabel("Title").fill("Confirm payment");
  await editor.getByText("Close ticket").click();
  await expect(page.getByText("You’re all caught up")).toBeVisible();
  await page.getByRole("button", { name: /Closed tickets/ }).click();
  await page.getByText("Confirm payment").click();
  await editor.getByText("Reopen ticket").click();
  await page.getByRole("button", { name: /Active tickets/ }).click();
  await expect(status).toHaveValue("Open");
  await page.getByRole("link", { name: "Trip overview" }).click();
  await expect(
    page.getByRole("heading", { name: "Trip overview" }),
  ).toBeVisible();
});

test("phone triage combines filters, search, grouping, and category shortcuts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const requests: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/api/")) requests.push(path);
  });
  await page.goto("/tickets");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const sidebar = page.getByRole("dialog", { name: "Sidebar" });
  await expect(
    sidebar.getByRole("link", { name: "Trip overview" }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole("link", { name: "Ticket triage" }),
  ).toHaveAttribute("aria-current", "page");
  await sidebar.getByRole("button", { name: "Close navigation" }).click();
  const rows = page.locator(".ticket-workspace").getByRole("listitem");
  await page.getByText("Try sample tickets").click();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByLabel("Category", { exact: true }).selectOption("Bugs");
  await page.getByLabel("Priority", { exact: true }).selectOption("High");
  await page.getByLabel("Status", { exact: true }).selectOption("In progress");
  await expect(rows).toHaveCount(1);
  await expect(page.getByText("Export drops the last column")).toBeVisible();
  await page.getByLabel("Search tickets").fill("missing");
  await expect(page.getByText("No matching tickets")).toBeVisible();
  await page.getByText("Clear filters").first().click();
  await page.getByLabel("Group by").selectOption("Status");
  await page.getByLabel("New ticket in Waiting").click();
  await expect(page.getByRole("dialog").getByLabel("Status")).toHaveValue(
    "Waiting",
  );
  await page.getByText("Cancel").click();
  await page.getByLabel("Group by").selectOption("None");
  await page.getByLabel("Sort by").selectOption("Priority first");
  await expect(rows.first()).toContainText("Checkout stalls");
  await page
    .getByLabel("Category", { exact: true })
    .selectOption("Documentation");
  await expect(rows).toHaveCount(2);
  await page.getByLabel("Group by").selectOption("Category");
  const toggle = page.getByRole("button", { name: /Documentation 2/ });
  await toggle.click();
  await expect(rows).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    requests.filter((path) => path === "/api/tickets").length,
  ).toBeGreaterThan(0);
});
