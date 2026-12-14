import { savedFilterAction } from "./saved-filter-action";
import { expectUncovered, fitsViewport } from "./layout";
import { pickupDateTrigger } from "./pickup-dates";
import { tripPreviewResponse } from "../trip-fixture";
import { expect, test } from "@playwright/test";
import { airportFilter } from "../saved-filter-fixture";

for (const width of [360, 768, 1440]) {
  test(`the filter controls fit a ${width}px viewport @webkit`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/trips?from=2016-01-10&to=2016-02-20&zip=10001");
    const form = page.getByRole("form", { name: "Filters" });
    await expectUncovered(pickupDateTrigger(form));
    await expectUncovered(form.getByLabel("Pickup ZIP code", { exact: true }));
    await expectUncovered(
      form.getByRole("button", { name: "Apply", exact: true }),
    );
    await fitsViewport(page);
  });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse([])),
  );
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-01", to: "2016-02-29", trips: 100 },
    }),
  );
  await page.route("**/api/saved-filters**", (route) =>
    route.fulfill({ json: { rows: [airportFilter], nextCursor: null } }),
  );
});

test("browser history closes the Saved filters picker when it leaves Explore @webkit", async ({
  page,
}) => {
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Records", exact: true }).click();
  const trigger = page.getByRole("button", {
    name: "Saved filters",
    exact: true,
  });
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  await trigger.click();
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");

  await page.goBack();
  await expect(page).toHaveURL("/analysis");
  await expect(picker).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Analysis runs", exact: true }),
  ).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL("/trips");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toHaveCount(0);
});

test("applying saved filters stays on the page and identifies the active filter", async ({
  page,
}) => {
  await page.goto("/trips?zip=10001");
  const trigger = page.getByRole("button", {
    name: "Saved filters",
    exact: true,
  });
  await trigger.click();
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  const option = picker.getByRole("button", {
    name: "Apply saved filters for Airport pickups",
    exact: true,
  });
  await expect(option).toBeVisible();
  await option.click();
  await expect(picker).toHaveCount(0);
  await expect(page).toHaveURL(
    "/trips?from=2016-01-10&to=2016-01-20&zip=11430",
  );
  await expect(pickupDateTrigger(page)).toContainText(/Jan 10\s*–\s*20, 2016/);
  await expect(page.getByLabel("Pickup ZIP code")).toHaveValue("11430");
  await expect(trigger).toContainText("Airport pickups");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(option).toContainText("Applied");
  await picker
    .getByRole("button", { name: "Show all trips", exact: true })
    .click();
  await expect(page).toHaveURL("/trips");
  await expect(trigger).toContainText("All trips");
});

test("reapplying the current saved filter clears unapplied edits at the same URL", async ({
  page,
}) => {
  const href = "/trips?from=2016-01-10&to=2016-01-20&zip=11430";
  await page.goto(href);
  const form = page.getByRole("form", { name: "Filters" });
  const zip = form.getByLabel("Pickup ZIP code");
  const pending = form.getByText("Unapplied changes", { exact: true });
  await zip.fill("10002");
  await expect(pending).toBeVisible();
  await form
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Saved filters" })
    .getByRole("button", { name: "Apply saved filters for Airport pickups" })
    .click();
  await expect(zip).toHaveValue("11430");
  await expect(pending).toBeHidden();
  await expect(
    form.getByRole("button", { name: "Save filters" }),
  ).toBeEnabled();
  await expect(page).toHaveURL(href);
});

test("filter picker supports keyboard dismissal and returns focus to its trigger", async ({
  page,
}) => {
  await page.goto("/trips");
  const trigger = page.getByRole("button", {
    name: "Saved filters",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("saved filter management returns to the chooser after editing and deletion", async ({
  page,
}) => {
  const ownedFilter = { ...airportFilter, is_owner: true };
  let savedFilters = [ownedFilter];
  let releaseDelete = () => {};
  const pendingDelete = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  await page.route("**/api/saved-filters**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const saved = { ...ownedFilter, ...request.postDataJSON(), version: 2 };
      savedFilters = [saved];
      return route.fulfill({ json: saved });
    }
    if (request.method() === "DELETE") {
      await pendingDelete;
      savedFilters = [];
      return route.fulfill({ json: { deleted: true } });
    }
    return route.fulfill({ json: { rows: savedFilters, nextCursor: null } });
  });
  await page.goto("/trips?from=2016-01-10&to=2016-01-20&zip=11430");
  const trigger = page.getByRole("button", {
    name: "Saved filters",
    exact: true,
  });
  await trigger.click();
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  await savedFilterAction(page, "Airport pickups", "Edit");
  const editor = page.getByRole("dialog", {
    name: "Edit saved filters",
    exact: true,
  });
  await expect(editor.getByRole("radio", { name: "Shared" })).toBeChecked();
  await editor
    .getByLabel("Filter name", { exact: true })
    .fill("Airport fare review");
  await editor
    .getByRole("button", { name: "Save filters", exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toContainText("Airport fare review");
  await trigger.click();
  await savedFilterAction(page, "Airport fare review", "Delete");
  const deletion = page.getByRole("dialog", {
    name: "Delete these saved filters?",
    exact: true,
  });
  await expect(deletion.getByRole("button", { name: "Cancel" })).toBeFocused();
  await deletion
    .getByRole("button", { name: "Delete filters", exact: true })
    .click();
  try {
    await expect(deletion).toBeVisible();
    await expect(
      deletion.getByRole("button", { name: "Deleting…" }),
    ).toBeDisabled();
    await expect(
      deletion.getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    await expect(
      deletion.getByRole("button", { name: "Close" }),
    ).toBeDisabled();
  } finally {
    releaseDelete();
  }
  await expect(deletion).toHaveCount(0);
  await expect(
    picker.getByRole("heading", { name: "No saved filters", exact: true }),
  ).toBeVisible();
  await expect(
    picker.getByRole("searchbox", { name: "Search all saved filters" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Custom filters");
});

test("loading more filters preserves keyboard focus and returns it to the chooser at the end @webkit", async ({
  page,
}) => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const second = {
    ...airportFilter,
    id: "57b7651d-c553-4fcf-815d-104cc57fd745",
    title: "City pickups",
  };
  await page.route("**/api/saved-filters**", async (route) => {
    if (new URL(route.request().url()).searchParams.has("cursor")) {
      await pending;
      return route.fulfill({ json: { rows: [second], nextCursor: null } });
    }
    return route.fulfill({
      json: {
        rows: [airportFilter],
        nextCursor: {
          id: airportFilter.id,
          pinned: true,
          updatedAt: "2026-11-14T10:00:00.000000Z",
        },
      },
    });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  const more = picker.getByRole("button", {
    name: "Load more filters",
    exact: true,
  });
  const search = picker.getByRole("searchbox", {
    name: "Search all saved filters",
  });
  await expect(search).toBeFocused();
  await picker
    .getByRole("button", { name: "Browse all filters", exact: true })
    .press("Enter");
  await expect(search).toBeFocused();
  await expect(more).toBeVisible();
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  const loading = picker.getByRole("button", {
    name: "Loading filters…",
    exact: true,
  });
  try {
    await expect(loading).toBeFocused();
    await expect(loading).toHaveAttribute("aria-busy", "true");
  } finally {
    release();
  }
  await expect(
    picker.getByRole("button", {
      name: "Apply saved filters for City pickups",
      exact: true,
    }),
  ).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
});

test("the desktop sidebar stays hidden on mobile before viewport detection @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await page.addInitScript(() => {
    const desktop = matchMedia("(max-width: 0px)");
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      query === "(max-width: 767px)" ? desktop : original(query);
  });
  await page.goto("/trips?from=2016-01-10&to=2016-02-20&zip=10001");

  const sidebar = page.locator(".wb-workspace > .wb-sidebar");
  await expect(sidebar).toBeAttached();
  await expect(sidebar).toBeHidden();
  await expect(pickupDateTrigger(page)).toBeVisible();
});
