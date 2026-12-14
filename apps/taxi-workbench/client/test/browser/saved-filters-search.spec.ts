import { fitsViewport } from "./layout";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type {
  SavedFilter,
  SavedFilterCursor,
} from "@effective-analytics/taxi-contracts/saved-filters";

const storageKey = "taxi.recent-user-filters";
const makeFilters = (): SavedFilter[] =>
  Array.from({ length: 1000 }, (_, index) => ({
    id: randomUUID(),
    title: `Finding ${index + 1}`,
    body: "Saved analysis",
    filters: { zip: "10001", from: "2016-01-01", to: "2016-01-31" },
    pinned: index < 3,
    version: 1,
    visibility: "shared",
    author: null,
    is_owner: true,
    created_at: new Date(
      Date.UTC(2026, 0, 1, 0, 0, 1000 - index),
    ).toISOString(),
    updated_at: new Date(
      Date.UTC(2026, 0, 1, 0, 0, 1000 - index),
    ).toISOString(),
  }));
function filterAt(rows: readonly SavedFilter[], index: number) {
  const row = rows[index];
  assert.ok(row, "Missing fixture filter");
  return row;
}
const cursorFor = (row: SavedFilter): SavedFilterCursor => ({
  id: row.id,
  pinned: row.pinned,
  updatedAt: row.updated_at.replace("Z", "000Z"),
});
const picker = (page: Page) =>
  page.getByRole("dialog", { name: "Saved filters", exact: true });
const openPicker = async (page: Page) => {
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  await expect(picker(page).getByRole("searchbox")).toBeFocused();
};
async function fixture(page: Page, getRows: () => SavedFilter[]) {
  await page.route("**/api/saved-filters**", async (route) => {
    const url = new URL(route.request().url());
    const tokens = (url.searchParams.get("q") ?? "")
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const ids: unknown = url.searchParams.has("ids")
      ? JSON.parse(url.searchParams.get("ids") ?? "[]")
      : null;
    const matches = getRows().filter(
      (row) =>
        (!Array.isArray(ids) || ids.includes(row.id)) &&
        tokens.every((token) =>
          `${row.title} ${row.author?.name ?? ""} ${row.author?.email ?? ""} ${row.body} ${row.filters.from} ${row.filters.to} ${row.filters.zip}`
            .toLowerCase()
            .includes(token),
        ),
    );
    const rawCursor = url.searchParams.get("cursor");
    const cursor: unknown = rawCursor ? JSON.parse(rawCursor) : null;
    const cursorId =
      cursor && typeof cursor === "object" && "id" in cursor ? cursor.id : null;
    const start = cursorId
      ? matches.findIndex((row) => row.id === cursorId) + 1
      : 0;
    const rows = matches.slice(start, start + 24);
    const last = rows.at(-1);
    await route.fulfill({
      json: {
        rows,
        nextCursor:
          last && start + rows.length < matches.length ? cursorFor(last) : null,
      },
    });
  });
}

test("creator attribution appears in shortcuts and search by email", async ({
  page,
}) => {
  const first = filterAt(makeFilters(), 0);
  const rows = [
    { ...first, author: { name: "Jordan Lee", email: "jlee@example.com" } },
    { ...first, id: randomUUID(), title: "Other filter" },
  ];
  await fixture(page, () => rows);
  await page.goto("/trips");
  await openPicker(page);
  const dialog = picker(page);
  const byline = dialog.getByText("by Jordan Lee");
  await expect(byline).toBeVisible();
  await expect(byline).toHaveAttribute("title", "jlee@example.com");
  await expect(dialog.getByText("Shared", { exact: true })).toHaveCount(2);
  await dialog.getByRole("searchbox").fill("jlee@example.com");
  await expect(dialog.getByText("Other filter")).toHaveCount(0);
  await expect(byline).toBeVisible();
  await expect(
    dialog.getByRole("button", {
      name: `Apply saved filters for ${first.title}`,
    }),
  ).toHaveAccessibleDescription(/Shared · Created by Jordan Lee/);
});

test("the saved filters popover allows outside interaction and uses nested menu focus @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rows = makeFilters().slice(0, 3);
  await fixture(page, () => rows);
  await page.goto("/trips");
  await openPicker(page);
  const dialog = picker(page);
  const search = dialog.getByRole("searchbox");
  const allTrips = dialog.getByRole("button", { name: "Show all trips" });
  const firstFilter = dialog.getByRole("button", {
    name: "Apply saved filters for Finding 1",
    exact: true,
  });
  await expect(firstFilter).toBeVisible();
  await search.press("ArrowDown");
  await expect(allTrips).toBeFocused();
  await allTrips.press("ArrowDown");
  await expect(firstFilter).toBeFocused();
  await firstFilter.press("ArrowUp");
  await expect(allTrips).toBeFocused();
  const more = dialog.getByRole("button", {
    name: "More actions for Finding 1",
  });
  await more.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Edit" })).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "Save a copy" }),
  ).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  const zip = page.getByRole("textbox", { name: "Pickup ZIP code" });
  await zip.click();
  await expect(dialog).toBeHidden();
  await expect(zip).toBeFocused();
  await zip.fill("10001");
  await expect(zip).toHaveValue("10001");

  await openPicker(page);
  await more.press("ArrowDown");
  await page.keyboard.press("Enter");
  const editor = page.getByRole("dialog", { name: "Edit saved filters" });
  await expect(
    editor.getByRole("textbox", { name: "Filter name" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(more).toBeFocused();

  await more.press("ArrowDown");
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  const confirmation = page.getByRole("dialog", {
    name: "Delete these saved filters?",
  });
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(confirmation).toBeHidden();
  await expect(more).toBeFocused();
});

test("the picker can replace a pending search and open the new result by keyboard", async ({
  page,
}) => {
  const rows = makeFilters();
  const target = {
    ...filterAt(rows, 999),
    title: "JFK winter exceptions",
    body: "Follow up flight delays",
    filters: { zip: "11430", from: "2016-02-01", to: "2016-02-29" },
  };
  rows[999] = target;
  await fixture(page, () => rows);
  await page.goto("/trips");
  await openPicker(page);
  const dialog = picker(page);
  await expect(
    dialog.getByRole("heading", { name: "Pinned", exact: true }),
  ).toBeVisible();
  expect(
    await dialog
      .getByRole("button", { name: /^Apply saved filters for/ })
      .count(),
  ).toBeLessThanOrEqual(10);
  const search = dialog.getByRole("searchbox", {
    name: "Search all saved filters",
  });
  const firstSearch = (url: URL) =>
    url.pathname === "/api/saved-filters" &&
    url.searchParams.get("q") === "Finding";
  await page.route(firstSearch, () => {
    // Leave the first request pending while the user changes the search.
  });
  await Promise.all([
    page.waitForRequest((request) => firstSearch(new URL(request.url()))),
    search.fill("Finding"),
  ]);
  await search.fill("flight delays");
  const targetButton = dialog.getByRole("button", {
    name: "Apply saved filters for JFK winter exceptions",
    exact: true,
  });
  await expect(targetButton).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /^Apply saved filters for/ }),
  ).toHaveCount(1);
  await expect(targetButton).toContainText("Pickup ZIP 11430");
  await expect(search).toHaveAttribute("aria-busy", "false");
  await search.press("ArrowDown");
  await expect(targetButton).toBeFocused();
  await targetButton.press("ArrowUp");
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await targetButton.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/from=2016-02-01&to=2016-02-29&zip=11430/);
  await expect(
    page.getByRole("button", { name: "Saved filters", exact: true }),
  ).toBeFocused();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
    .toBe(JSON.stringify([target.id]));
  await openPicker(page);
  await expect(
    dialog.getByRole("heading", { name: "Recently used", exact: true }),
  ).toBeVisible();
  await expect(targetButton).toHaveCount(1);
  await search.fill("Other finding");
  await search.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Saved filters", exact: true }),
  ).toBeFocused();
  await openPicker(page);
  await expect(search).toHaveValue("");
  await expect(
    dialog.getByRole("heading", { name: "Pinned", exact: true }),
  ).toBeVisible();
});

test("personal recents hydrate fresh records, deduplicate pins and discard deleted IDs across reload", async ({
  page,
}) => {
  let rows = makeFilters();
  const target = filterAt(rows, 999);
  const pinned = filterAt(rows, 0);
  const missing = randomUUID();
  await fixture(page, () => rows);
  await page.goto("/trips");
  await page.evaluate(
    ({ key, ids }) => localStorage.setItem(key, JSON.stringify(ids)),
    { key: storageKey, ids: [target.id, pinned.id, missing] },
  );
  await openPicker(page);
  await expect(
    picker(page).getByRole("button", {
      name: "Apply saved filters for Finding 1",
      exact: true,
    }),
  ).toHaveCount(1);
  await expect(
    picker(page).getByRole("button", {
      name: "Apply saved filters for Finding 1000",
      exact: true,
    }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
    .toBe(JSON.stringify([target.id, pinned.id]));
  await picker(page).getByRole("searchbox").press("Escape");
  rows = rows.map((row) =>
    row.id === target.id
      ? {
          ...row,
          title: "Renamed by teammate",
          filters: { zip: "10019" },
          version: 2,
        }
      : row,
  );
  await page.reload();
  await openPicker(page);
  await picker(page)
    .getByRole("button", {
      name: "Apply saved filters for Renamed by teammate",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(/zip=10019/);
  rows = rows.filter((row) => row.id !== target.id);
  await openPicker(page);
  await expect(
    picker(page).getByRole("button", {
      name: "Apply saved filters for Renamed by teammate",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
    .toBe(JSON.stringify([pinned.id]));
});

test("pinning and applying before recent hydration finishes preserves older recent IDs", async ({
  page,
}) => {
  const rows = makeFilters();
  const previous = filterAt(rows, 700);
  let target = { ...filterAt(rows, 999), title: "Airport exception review" };
  rows[999] = target;
  await fixture(page, () => rows);
  let release: (() => void) | undefined;
  let requested: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/saved-filters**", async (route) => {
    const ids = new URL(route.request().url()).searchParams.get("ids");
    if (!ids) return route.fallback();
    requested?.();
    await gate;
    return route.fallback();
  });
  await page.route(`**/api/saved-filters/${target.id}/pin`, (route) => {
    target = { ...target, pinned: true, version: 2 };
    rows[999] = target;
    return route.fulfill({ json: target });
  });
  await page.goto("/trips");
  await page.evaluate(
    ({ key, id }) => localStorage.setItem(key, JSON.stringify([id])),
    { key: storageKey, id: previous.id },
  );
  await openPicker(page);
  await started;
  const search = picker(page).getByRole("searchbox");
  await search.fill("Airport exception review");
  await picker(page)
    .getByRole("button", { name: "Pin Airport exception review", exact: true })
    .click();
  await expect(
    picker(page).getByRole("button", {
      name: "Unpin Airport exception review",
      exact: true,
    }),
  ).toBeVisible();
  await expect(search).toBeFocused();
  await search.press("Enter");
  await expect(picker(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
    .toBe(JSON.stringify([target.id, previous.id]));
  release?.();
  await openPicker(page);
  await expect(
    picker(page).getByRole("heading", { name: "Recently used", exact: true }),
  ).toBeVisible();
  await expect(
    picker(page).getByRole("button", {
      name: `Apply saved filters for ${previous.title}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
    .toBe(JSON.stringify([target.id, previous.id]));
});

test("same-name filters expose different dates, remain selectable on mobile, and recover from no matches", async ({
  page,
}) => {
  const rows = makeFilters();
  rows[998] = {
    ...filterAt(rows, 998),
    title: "Midtown review",
    filters: { zip: "10001", from: "2016-01-01", to: "2016-01-07" },
  };
  rows[999] = {
    ...filterAt(rows, 999),
    title: "Midtown review",
    filters: { zip: "10001", from: "2016-01-08", to: "2016-01-14" },
  };
  await fixture(page, () => rows);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/trips");
  await openPicker(page);
  const search = picker(page).getByRole("searchbox");
  await search.fill("no-such-filter");
  await expect(
    picker(page).getByRole("heading", {
      name: "No matching filters",
      exact: true,
    }),
  ).toBeVisible();
  await picker(page)
    .getByRole("button", { name: "Clear search", exact: true })
    .click();
  await search.fill("Midtown review");
  const matches = picker(page).getByRole("button", {
    name: "Apply saved filters for Midtown review",
    exact: true,
  });
  await expect(matches).toHaveCount(2);
  const firstDates = "Jan 1, 2016 – Jan 7, 2016";
  const secondDates = "Jan 8, 2016 – Jan 14, 2016";
  const first = matches.filter({ hasText: firstDates });
  const second = matches.filter({ hasText: secondDates });
  await expect(first.getByText(firstDates, { exact: true })).toBeVisible();
  await expect(first).toHaveAccessibleDescription(new RegExp(firstDates));
  await expect(second.getByText(secondDates, { exact: true })).toBeVisible();
  await expect(second).toHaveAccessibleDescription(new RegExp(secondDates));
  await fitsViewport(page);
  await second.click();
  await expect(page).toHaveURL(
    "/trips?from=2016-01-08&to=2016-01-14&zip=10001",
  );
});
