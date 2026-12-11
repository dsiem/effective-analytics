import { savedViewAction } from "./saved-view-action";
import { expectUncovered, fitsViewport } from "./layout";
import { pickupDateTrigger } from "./pickup-dates";
import { tripPreviewResponse } from "../trip-fixture";
import { expect, test } from "@playwright/test";
import { airportView } from "../saved-view-fixture";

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
  await page.route("**/api/saved-views**", (route) =>
    route.fulfill({ json: { rows: [airportView], nextCursor: null } }),
  );
});

test("browser history closes the Saved Views picker when it leaves Explore @webkit", async ({
  page,
}) => {
  await page.route("**/api/analysis-runs", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/analysis");
  await page.getByRole("link", { name: "Trip explorer", exact: true }).click();
  const trigger = page.getByRole("button", {
    name: "Saved views",
    exact: true,
  });
  const picker = page.getByRole("dialog", { name: "Saved views", exact: true });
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

test("opening a saved view applies its filters in place and identifies the active view", async ({
  page,
}) => {
  await page.goto("/trips?zip=10001");
  const trigger = page.getByRole("button", {
    name: "Saved views",
    exact: true,
  });
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "Saved views", exact: true });
  const option = picker.getByRole("button", {
    name: "Open saved view for Airport pickups",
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

test("reopening the applied saved view clears unapplied edits at the same URL", async ({
  page,
}) => {
  const href = "/trips?from=2016-01-10&to=2016-01-20&zip=11430";
  await page.goto(href);
  const form = page.getByRole("form", { name: "Filters" });
  const zip = form.getByLabel("Pickup ZIP code");
  const pending = form.getByText("Unapplied changes", { exact: true });
  await zip.fill("10002");
  await expect(pending).toBeVisible();
  await form.getByRole("button", { name: "Saved views", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Saved views" })
    .getByRole("button", { name: "Open saved view for Airport pickups" })
    .click();
  await expect(zip).toHaveValue("11430");
  await expect(pending).toBeHidden();
  await expect(form.getByRole("button", { name: "Save view" })).toBeEnabled();
  await expect(page).toHaveURL(href);
});

test("view chooser supports keyboard dismissal and returns focus to its trigger", async ({
  page,
}) => {
  await page.goto("/trips");
  const trigger = page.getByRole("button", {
    name: "Saved views",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Saved views", exact: true });
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("saved view management returns to the chooser after editing and deletion", async ({
  page,
}) => {
  const ownedView = { ...airportView, is_owner: true };
  let views = [ownedView];
  let releaseDelete = () => {};
  const pendingDelete = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  await page.route("**/api/saved-views**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const saved = { ...ownedView, ...request.postDataJSON(), version: 2 };
      views = [saved];
      return route.fulfill({ json: saved });
    }
    if (request.method() === "DELETE") {
      await pendingDelete;
      views = [];
      return route.fulfill({ json: { deleted: true } });
    }
    return route.fulfill({ json: { rows: views, nextCursor: null } });
  });
  await page.goto("/trips?from=2016-01-10&to=2016-01-20&zip=11430");
  const trigger = page.getByRole("button", {
    name: "Saved views",
    exact: true,
  });
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "Saved views", exact: true });
  await savedViewAction(page, "Airport pickups", "Edit");
  const editor = page.getByRole("dialog", {
    name: "Edit saved view",
    exact: true,
  });
  await expect(editor.getByRole("radio", { name: "Shared" })).toBeChecked();
  await editor
    .getByLabel("View name", { exact: true })
    .fill("Airport fare review");
  await editor.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toContainText("Airport fare review");
  await trigger.click();
  await savedViewAction(page, "Airport fare review", "Delete");
  const deletion = page.getByRole("dialog", {
    name: "Delete this saved view?",
    exact: true,
  });
  await expect(deletion.getByRole("button", { name: "Cancel" })).toBeFocused();
  await deletion
    .getByRole("button", { name: "Delete view", exact: true })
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
    picker.getByRole("heading", { name: "No saved views", exact: true }),
  ).toBeVisible();
  await expect(
    picker.getByRole("searchbox", { name: "Search all saved views" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Custom view");
});

test("loading more views preserves keyboard focus and returns it to the chooser at the end @webkit", async ({
  page,
}) => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const second = {
    ...airportView,
    id: "57b7651d-c553-4fcf-815d-104cc57fd745",
    title: "City pickups",
  };
  await page.route("**/api/saved-views**", async (route) => {
    if (new URL(route.request().url()).searchParams.has("cursor")) {
      await pending;
      return route.fulfill({ json: { rows: [second], nextCursor: null } });
    }
    return route.fulfill({
      json: {
        rows: [airportView],
        nextCursor: {
          id: airportView.id,
          pinned: true,
          updatedAt: "2026-11-14T10:00:00.000000Z",
        },
      },
    });
  });
  await page.goto("/trips");
  await page.getByRole("button", { name: "Saved views", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Saved views", exact: true });
  const more = picker.getByRole("button", {
    name: "Load more views",
    exact: true,
  });
  const search = picker.getByRole("searchbox", {
    name: "Search all saved views",
  });
  await expect(search).toBeFocused();
  await picker
    .getByRole("button", { name: "Browse all views", exact: true })
    .press("Enter");
  await expect(search).toBeFocused();
  await expect(more).toBeVisible();
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  const loading = picker.getByRole("button", {
    name: "Loading views…",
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
      name: "Open saved view for City pickups",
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
