import { savedFilterAction } from "./saved-filter-action";
import { fitsViewport } from "./layout";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type {
  SavedFilter,
  SavedFilterCursor,
} from "@effective-analytics/taxi-contracts/saved-filters";

const makeSavedFilters = (count: number): SavedFilter[] =>
  Array.from({ length: count }, (_, index) => ({
    id: randomUUID(),
    title: `Finding ${index + 1}`,
    body: "Saved analysis",
    filters: { zip: "10001" },
    pinned: false,
    version: 1,
    visibility: "shared",
    author: null,
    is_owner: true,
    created_at: new Date(
      Date.UTC(2026, 0, 1, 0, 0, count - index),
    ).toISOString(),
    updated_at: new Date(
      Date.UTC(2026, 0, 1, 0, 0, count - index),
    ).toISOString(),
  }));

const cursorFor = (savedFilter: SavedFilter): SavedFilterCursor => ({
  id: savedFilter.id,
  pinned: savedFilter.pinned,
  updatedAt: savedFilter.updated_at.replace("Z", "000Z"),
});

test("pinning a saved filter on the second page moves it to the top without losing or duplicating filters", async ({
  page,
}) => {
  let saved = makeSavedFilters(25);
  await page.route("**/api/saved-filters**", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "PATCH") {
      const id = url.pathname.split("/").at(-2);
      const savedFilter = saved.find((entry) => entry.id === id);
      expect(savedFilter).toBeDefined();
      if (!savedFilter) throw new Error("Missing fixture saved filter");
      const updated = {
        ...savedFilter,
        ...route.request().postDataJSON(),
        version: savedFilter.version + 1,
      };
      saved = [updated, ...saved.filter((entry) => entry.id !== id)];
      return route.fulfill({ json: updated });
    }
    const cursor = url.searchParams.get("cursor");
    const start = cursor
      ? saved.findIndex(
          (savedFilter) =>
            savedFilter.id === (JSON.parse(cursor) as SavedFilterCursor).id,
        ) + 1
      : 0;
    const rows = saved.slice(start, start + 24);
    const last = rows.at(-1);
    return route.fulfill({
      json: {
        rows,
        nextCursor:
          start + rows.length < saved.length && last ? cursorFor(last) : null,
      },
    });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/trips?zip=10001");
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  const headings = page.getByRole("button", {
    name: /^Apply saved filters for Finding /,
  });
  await page
    .getByRole("button", { name: "Browse all filters", exact: true })
    .click();
  await expect(headings).toHaveCount(24);
  const more = page.getByRole("button", {
    name: "Load more filters",
    exact: true,
  });
  await more.click();
  await expect(headings).toHaveCount(25);
  await expect(more).not.toBeVisible();
  await expect(
    page.getByText("25 saved filters shown", { exact: false }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Pin Finding 25", exact: true })
    .click();
  await expect(headings.first()).toHaveAccessibleName(
    "Apply saved filters for Finding 25",
  );
  await expect(headings).toHaveCount(25);
  await expect(
    page.getByRole("button", {
      name: "Apply saved filters for Finding 25",
      exact: true,
    }),
  ).toHaveCount(1);
  await savedFilterAction(page, "Finding 25", "Edit");
  await expect(
    page.getByRole("dialog", { name: "Edit saved filters" }),
  ).toContainText("Pickup ZIP 10001");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Edit saved filters" }),
  ).toHaveCount(0);
  await fitsViewport(page);
});

test("a failed next page keeps existing saved filters visible and can be retried", async ({
  page,
}) => {
  const saved = makeSavedFilters(25);
  const boundary = saved[23];
  if (!boundary) throw new Error("Missing fixture saved filter");
  let failing = true;
  await page.route("**/api/saved-filters**", (route) => {
    const next = new URL(route.request().url()).searchParams.has("cursor");
    if (next && failing)
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: "lakebase_unavailable",
            message: "Saved filters are temporarily unavailable.",
          },
        },
      });
    return route.fulfill({
      json: {
        rows: next ? [boundary, ...saved.slice(24)] : saved.slice(0, 24),
        nextCursor: next ? null : cursorFor(boundary),
      },
    });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  const headings = page.getByRole("button", {
    name: /^Apply saved filters for Finding /,
  });
  await page
    .getByRole("button", { name: "Browse all filters", exact: true })
    .click();
  await expect(headings).toHaveCount(24);
  await page.getByRole("button", { name: "Load more filters" }).click();
  const picker = page.getByRole("dialog", {
    name: "Saved filters",
    exact: true,
  });
  await expect(picker.getByRole("alert")).toHaveText(
    "Saved filters are temporarily unavailable.",
  );
  await expect(headings).toHaveCount(24);
  failing = false;
  await page.getByRole("button", { name: "Retry loading filters" }).click();
  await expect(headings).toHaveCount(25);
  await expect(picker.getByRole("alert")).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load more filters" }),
  ).not.toBeVisible();
});
