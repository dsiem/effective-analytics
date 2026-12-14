import { fitsViewport } from "./layout";
import { settledFormDialog } from "./form-dialog";
import { savedFilterAction } from "./saved-filter-action";
import { expect, test } from "@playwright/test";
import type { SavedFilter } from "@effective-analytics/taxi-contracts/saved-filters";

const filters = { from: "2016-01-10", to: "2016-01-20", zip: "10001" };
const query = new URLSearchParams(filters).toString();
const savedFilter: SavedFilter = {
  id: "8aa0cc1a-6033-4fd0-9a61-908958570382",
  title: "Airport pickup patterns",
  body: "Compare these fares with the next week.",
  filters: { to: "2016-02-20", zip: "11430" },
  pinned: false,
  version: 1,
  visibility: "shared",
  author: null,
  is_owner: true,
  created_at: "2026-11-13T10:00:00Z",
  updated_at: "2026-11-13T10:00:00Z",
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-01", to: "2016-02-29", trips: 21932 },
    }),
  );
  await page.route("**/api/saved-filters", (route) =>
    route.fulfill({ json: { rows: [savedFilter], nextCursor: null } }),
  );
});

test("Explore applies changes before saving and applies saved filters on the current page @webkit", async ({
  page,
}) => {
  await page.goto(`/trips?${query}`);
  const filtersForm = page.getByRole("form", { name: "Filters" });
  // Saving stays unavailable until the draft is applied.
  await page
    .getByRole("textbox", { name: "Pickup ZIP code", exact: true })
    .fill("10002");
  await expect(
    filtersForm.getByRole("button", { name: "Save filters", exact: true }),
  ).toBeDisabled();
  await filtersForm.getByRole("button", { name: "Apply", exact: true }).click();
  await filtersForm
    .getByRole("button", { name: "Save filters", exact: true })
    .click();
  const dialog = await settledFormDialog(page, "Name these filters");
  await expect(dialog).toContainText("Jan 10, 2016 – Jan 20, 2016");
  await expect(dialog).toContainText("Pickup ZIP 10002");
  await expect(dialog).toContainText(
    "Copy the page link to keep table filters and sorting.",
  );
  await expect(dialog.getByRole("radio", { name: "Private" })).toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: "Private" }),
  ).toHaveAccessibleDescription("Only you");
  await dialog
    .getByRole("textbox", { name: "Filter name", exact: true })
    .fill("Weekday pickups");
  await dialog
    .getByRole("textbox", { name: "Finding (optional)", exact: true })
    .fill("Review the unusually high fares.");
  const submissions: unknown[] = [];
  await page.route("**/api/saved-filters", (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const input = route.request().postDataJSON();
    submissions.push(input);
    return route.fulfill({
      json: { ...savedFilter, ...input, is_owner: true, version: 1 },
    });
  });
  await dialog
    .getByRole("button", { name: "Save filters", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  expect(submissions).toMatchObject([
    {
      title: "Weekday pickups",
      visibility: "private",
      body: "Review the unusually high fares.",
      filters: { ...filters, zip: "10002" },
    },
  ]);
  await expect(
    filtersForm.getByRole("button", { name: "Saved filters", exact: true }),
  ).toContainText("Weekday pickups");
  await expect(page).toHaveURL(
    `/trips?${new URLSearchParams({ ...filters, zip: "10002" })}`,
  );
  await expect(
    page.getByRole("textbox", { name: "Pickup ZIP code", exact: true }),
  ).toHaveValue("10002");
  await expect(page.getByRole("status")).toContainText(
    "Saved “Weekday pickups”",
  );
  await filtersForm
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  await expect(
    picker.getByRole("button", {
      name: `Apply saved filters for ${savedFilter.title}`,
      exact: true,
    }),
  ).toBeVisible();
  await picker
    .getByRole("button", {
      name: `Apply saved filters for ${savedFilter.title}`,
    })
    .click();
  await expect(picker).toHaveCount(0);
  await expect(page).toHaveURL("/trips?to=2016-02-20&zip=11430");
});

test("editing a saved filter preserves its dates and ZIP until applied", async ({
  page,
}) => {
  await page.goto(`/trips?${query}`);
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  await savedFilterAction(page, savedFilter.title, "Edit");
  const dialog = page.getByRole("dialog", { name: "Edit saved filters" });
  await expect(dialog).toContainText("Original filters");
  await expect(dialog).toContainText("Through Feb 20, 2016");
  await expect(dialog).toContainText("Pickup ZIP 11430");
  await expect(dialog).toContainText(
    "Editing the name, finding, or access keeps the original pickup dates and ZIP",
  );
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const apply = page.getByRole("button", {
    name: `Apply saved filters for ${savedFilter.title}`,
  });
  await expect(apply).toContainText(savedFilter.title);
  await apply.click();
  await expect(page).toHaveURL("/trips?to=2016-02-20&zip=11430");
});

test("Genie sends the applied Records filters when a draft ZIP differs", async ({
  page,
}) => {
  const operation = { conversationId: "conversation", messageId: "message" };
  let submitted: unknown;
  await page.route("**/api/genie", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: operation });
  });
  await page.route("**/api/genie/conversation/messages/message", (route) =>
    route.fulfill({
      json: { ...operation, state: "completed", status: "COMPLETED" },
    }),
  );
  await page.route(
    "**/api/genie/conversation/messages/message/result",
    (route) =>
      route.fulfill({
        json: { ...operation, text: "Filtered trip count", queries: [] },
      }),
  );
  await page.goto(`/trips?${query}`);
  await page.getByLabel("Pickup ZIP code").fill("10002");
  await page
    .locator("header")
    .getByRole("button", { name: "Ask Genie", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Ask a question about taxi data" })
    .fill("Count trips");
  await page
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect(
    page.getByText("Filtered trip count", { exact: true }),
  ).toBeVisible();
  expect(submitted).toEqual({
    content: "Count trips",
    filters,
  });
  await page.getByRole("button", { name: "Close Genie" }).click();
  await expect(page).toHaveURL(`/trips?${query}`);
});

test("context and saved-filter actions fit a narrow mobile viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const savedFilters of [true, false]) {
    await page.goto(`${savedFilters ? "/trips" : "/"}?${query}`);
    await page
      .getByRole("button", {
        name: savedFilters ? "Saved filters" : "Ask Genie",
        exact: true,
      })
      .click();
    const context = savedFilters
      ? page.getByRole("dialog", { name: "Saved filters", exact: true })
      : page.getByRole("region", { name: /^Context for/ });
    await expect(context).toContainText(
      savedFilters ? "Pickup ZIP 11430" : "Pickup ZIP 10001",
    );
    await expect(
      savedFilters ? context.getByRole("searchbox") : context,
    ).toBeInViewport();
    await fitsViewport(page);
  }
});
