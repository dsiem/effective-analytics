import { choose } from "./table-select";
import { expectUncovered, fitsViewport } from "./layout";
import { pickupDateTrigger } from "./pickup-dates";
import { tripDetails, tripPreviewResponse } from "../trip-fixture";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { gpsFixture } from "../gps-fixture";
import type { Overview } from "@effective-analytics/taxi-contracts/overview";
import type { Trip } from "@effective-analytics/taxi-contracts/trips";

// Deliberately offline review data: production continues to use the warehouse.
const daily = Array.from({ length: 31 }, (_, index) => {
  const trips =
    100 * Math.round(2400 + Math.sin(index * 0.8) * 520 + index * 18);
  return {
    day: `2016-01-${String(index + 1).padStart(2, "0")}`,
    trips,
    revenue: trips * 13.42,
  };
});
const total = daily.reduce((sum, row) => sum + row.trips, 0);
const overview: Overview = {
  summary: {
    trips: total,
    revenue: total * 13.42,
    avg_fare: 13.42,
    avg_distance: 2.8,
    avg_duration: 14.6,
  },
  daily,
  hourly: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    revenue: 13420 * (hour + 1),
    trips:
      100 *
      Math.round(
        800 +
          2400 * Math.exp(-((hour - 18) ** 2) / 28) +
          1300 * Math.exp(-((hour - 9) ** 2) / 12),
      ),
    avg_fare: 13.42,
  })),
  zones: [
    "10001",
    "10019",
    "10022",
    "10016",
    "10003",
    "10036",
    "10017",
    "10023",
    "10011",
    "11430",
  ].map((zip, index) => {
    const trips = 1_421_858 - index * 110_000;
    return { zip, trips, revenue: trips * 13.42, avg_fare: 13.42 };
  }),
  queriedAt: "2026-11-14T10:00:00Z",
};
const trips: Trip[] = Array.from({ length: 8 }, (_, index) => ({
  trip_id: `visual-trip-${index}`,
  pickup_at: `2016-01-31 ${String(18 - index).padStart(2, "0")}:24:00`,
  dropoff_at: `2016-01-31 ${String(18 - index).padStart(2, "0")}:42:00`,
  pickup_zip: "10001",
  dropoff_zip: "10019",
  distance: 2.8 + index * 0.3,
  fare: 13.5 + index * 2.5,
  duration: 18,
  details: tripDetails,
}));
const query = "?from=2016-01-01&to=2016-01-31";

async function capture(
  page: Page,
  info: TestInfo,
  name: string,
  fullPage = true,
) {
  if (process.env.CAPTURE_TEST_SCREENSHOTS !== "1") return;
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

// Catch the regression that flattened every button variant into the same box.
async function primaryIsDistinct(page: Page) {
  const primary = page.getByRole("button", { name: "Apply", exact: true });
  const secondary = page.getByRole("button", {
    name: "Saved filters",
    exact: true,
  });
  const zip = page.getByRole("textbox", {
    name: "Pickup ZIP code",
    exact: true,
  });
  await expect(primary).toBeDisabled();
  const disabledBackground = await primary.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await zip.fill("10019");
  await expect(primary).toBeEnabled();
  await expect(primary).not.toHaveCSS("background-color", disabledBackground);
  const primaryStyle = await primary.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      color: style.color,
      height: element.getBoundingClientRect().height,
    };
  });
  expect(primaryStyle.background).not.toBe(
    await secondary.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  );
  expect(primaryStyle.color).not.toBe(primaryStyle.background);
  expect(primaryStyle.height).toBeGreaterThanOrEqual(36);
  await zip.clear();
  await expect(primary).toBeDisabled();
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    if (path === "/api/trips") return route.fulfill(tripPreviewResponse(trips));
    const data: Record<string, unknown> = {
      "/api/me": { name: "Avery Morgan", email: "avery@example.com" },
      "/api/metadata": { from: "2016-01-01", to: "2016-02-29", trips: total },
      "/api/overview": overview,
      "/api/hotspots": gpsFixture(),
      "/api/trip-details": trips.find(
        (trip) => trip.trip_id === searchParams.get("tripId"),
      ),
      "/api/trip-comment-counts": Object.fromEntries(
        trips.map((trip, index) => [
          trip.trip_id,
          [3, 0, 12, 0, 1, 0, 0, 4][index],
        ]),
      ),
      "/api/saved-filters": {
        rows: [
          {
            id: "57b7651d-c553-4fcf-815d-104cc57fd745",
            title: "Midtown evening pickups",
            body: "Review the evening pickup peak and compare fares across the busiest ZIP codes.",
            filters: { from: "2016-01-01", to: "2016-01-31", zip: "10001" },
            version: 1,
            pinned: true,
            visibility: "shared",
            author: { name: "Jordan Lee", email: "jordan@example.com" },
            is_owner: false,
            created_at: "2026-11-14T10:00:00Z",
            updated_at: "2026-11-14T10:00:00Z",
          },
          {
            id: "a95a2173-10d9-40bb-ac51-c40ade5aec26",
            title: "Airport fare review",
            body: "Check the Friday fare increase before sharing.",
            filters: { from: "2016-01-01", to: "2016-01-31", zip: "11430" },
            version: 1,
            pinned: true,
            visibility: "private",
            author: { name: "Avery Morgan", email: "avery@example.com" },
            is_owner: true,
            created_at: "2026-11-13T10:00:00Z",
            updated_at: "2026-11-13T10:00:00Z",
          },
        ],
        nextCursor: null,
      },
      "/api/trip-comments": {
        rows: [
          {
            id: "c2222511-09bb-4c34-bbbb-699c90e67729",
            trip: trips[0],
            body: "This fare is consistent with the other Midtown trips. Compare it with the evening average before investigating further.",
            author: { name: "Jordan Lee", email: "jordan@example.com" },
            created_at: "2026-11-14T10:00:00Z",
          },
        ],
        nextCursor: null,
      },
    };
    return route.fulfill({
      status: path in data ? 200 : 404,
      json: data[path] ?? { message: "Unmocked visual review request" },
    });
  });
  // Omit network tiles to make review repeatable offline.
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4//8/AwAI/AL+X8f5WQAAAABJRU5ErkJggg==",
        "base64",
      ),
    }),
  );
});

for (const { width, hasTouch } of [
  { width: 390, hasTouch: true },
  { width: 1280, hasTouch: false },
]) {
  test.describe(`overview controls at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch });
    test("overview controls share height and field text size @webkit", async ({
      page,
    }) => {
      await page.goto(`/${query}`);
      const genie = page.getByRole("button", {
        name: "Ask Genie",
        exact: true,
      });
      const map = page.getByRole("link", { name: "View pickup map" });
      const chartAction = page.getByRole("button", {
        name: "Ask Genie about top pickup ZIP codes",
      });
      const zip = page.getByRole("textbox", { name: "Pickup ZIP code" });
      const dates = pickupDateTrigger(page);
      const apply = page.getByRole("button", { name: "Apply", exact: true });
      await expect(map).toBeVisible();
      for (const control of [
        map,
        genie,
        chartAction,
        zip,
        dates,
        page.getByRole("tablist", { name: "Overview metric" }),
        apply,
        page.getByRole("button", { name: "Saved filters", exact: true }),
      ]) {
        await expect(control).toHaveCSS("height", "36px");
      }
      await expect(chartAction).toHaveCSS("width", "36px");
      const inset = await genie.evaluate(
        (control) => getComputedStyle(control).paddingInlineStart,
      );
      for (const control of [map, zip, dates]) {
        await expect(control).toHaveCSS("padding-inline-start", inset);
      }
      const controlFontSize = await apply.evaluate(
        (control) => getComputedStyle(control).fontSize,
      );
      await expect(dates).toHaveCSS("font-size", controlFontSize);
      await expect(zip).toHaveCSS("font-size", controlFontSize);
      await zip.fill("10019");
      await expect(zip).toHaveCSS("font-size", controlFontSize);
      await fitsViewport(page);

      await genie.click();
      const helper = page.getByRole("dialog", { name: "Genie", exact: true });
      const question = helper.getByRole("textbox", {
        name: "Ask a question about taxi data",
      });
      for (const control of [
        question,
        helper.getByLabel("Genie mode"),
        helper.getByRole("button", { name: "Send" }),
      ]) {
        await expect(control).toHaveCSS("height", "36px");
      }
      await expect(question).toHaveCSS("font-size", controlFontSize);
    });
  });
}

for (const width of [390, 1280]) {
  test(`revenue axis labels fit the chart at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${query}`);
    await page.getByRole("tab", { name: "Revenue", exact: true }).click();
    const chart = page.getByRole("group", {
      name: "Fare revenue by pickup date",
    });
    await expect(chart.getByText("$0", { exact: true })).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const overflowingTicks = await chart.evaluate((svg) => {
      const bounds = svg.getBoundingClientRect();
      return [...svg.querySelectorAll(".wb-chart-tick")]
        .filter((tick) => {
          const label = tick.getBoundingClientRect();
          return (
            label.left < bounds.left ||
            label.right > bounds.right ||
            label.top < bounds.top ||
            label.bottom > bounds.bottom
          );
        })
        .map((tick) => tick.textContent);
    });
    expect(overflowingTicks).toEqual([]);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  const widths =
    process.env.CAPTURE_TEST_SCREENSHOTS === "1"
      ? [390, 1440]
      : [colorScheme === "light" ? 1440 : 390];
  for (const width of widths) {
    test(`populated workspace and overlays in ${colorScheme} at ${width}px @chromium`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`/${query}`);
      const ranking = page.getByRole("table", {
        name: "Top pickup ZIP codes",
        exact: true,
      });
      await expect(
        ranking.getByRole("cell", { name: "1,421,858", exact: true }),
      ).toBeVisible();
      await primaryIsDistinct(page);
      await fitsViewport(page);
      const tickHeights = await page
        .locator(".wb-chart-tick")
        .evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
      expect(tickHeights.every((height) => height >= 8)).toBe(true);
      const metrics = page.locator(".wb-metrics > .wb-card");
      await expect(metrics).toHaveCount(4);
      // Cards in the same row overlap vertically even when their text wraps.
      const firstRow = await metrics.evaluateAll((cards) => {
        const boxes = cards.map((card) => card.getBoundingClientRect());
        const first = boxes[0]!;
        return boxes.filter((box) => box.top < first.top + first.height / 2)
          .length;
      });
      expect(firstRow).toBe(width === 390 ? 2 : 4);
      await capture(page, info, "overview");
      if (width === 390) {
        await page
          .getByRole("button", { name: "Open navigation", exact: true })
          .click();
      }
      await page
        .getByRole("button", { name: "Theme: System", exact: true })
        .click();
      await expect(page.getByRole("menu")).toBeFocused();
      await fitsViewport(page);
      await capture(page, info, "theme-menu", false);
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("button", { name: "Theme: System", exact: true }),
      ).toBeFocused();
      if (width === 390) {
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("dialog", { name: "Sidebar", exact: true }),
        ).toHaveCount(0);
      }
      await ranking.getByRole("row").last().scrollIntoViewIfNeeded();
      const topBar = page.getByRole("banner");
      await expect(topBar).toBeInViewport({ ratio: 0.95 });
      await topBar
        .getByRole("button", { name: "Ask Genie", exact: true })
        .click();
      const helper = page.getByRole("dialog", { name: "Genie", exact: true });
      await expect(
        helper.getByRole("button", {
          name: "Explain the main patterns in this view.",
          exact: true,
        }),
      ).toBeVisible();
      const mode = helper.getByLabel("Genie mode");
      await expect(mode).toHaveText("Chat");
      await choose(mode, "Agent");
      await expect(mode).toHaveText("Agent");
      await capture(page, info, "genie-helper", false);
      await helper
        .getByRole("button", { name: "Close Genie", exact: true })
        .click();
      await page.goto(`/trips${query}`);
      const table = page.getByRole("table", {
        name: "Matching trips",
        exact: true,
      });
      await expect(table).toHaveAttribute(
        "aria-rowcount",
        String(trips.length + 1),
      );
      await fitsViewport(page);
      await expect(
        page.getByRole("button", { name: /^Ask Genie/ }),
      ).toHaveCount(1);
      await capture(page, info, "trips");
      await page
        .getByRole("button", { name: "Ask Genie", exact: true })
        .click();
      await expect(
        helper.getByRole("button", {
          name: "How many trips were there in total?",
          exact: true,
        }),
      ).toBeVisible();
      await capture(page, info, "records-genie", false);
      await helper
        .getByRole("button", { name: "Close Genie", exact: true })
        .click();
      await table
        .getByRole("button", { name: /^Details and comments for trip/ })
        .first()
        .click();
      const inspector = page.getByRole("dialog", {
        name: "Record details",
        exact: true,
      });
      await expect(
        inspector.getByText("Jordan Lee", { exact: true }),
      ).toBeVisible();
      await expect(inspector).toBeInViewport({ ratio: 0.95 });
      await expectUncovered(
        inspector.getByRole("textbox", { name: "Add a comment" }),
      );
      await capture(page, info, "trip-inspector", false);
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "Saved filters", exact: true })
        .click();
      await expectUncovered(
        page.getByRole("button", {
          name: "Apply saved filters for Midtown evening pickups",
        }),
      );
      await capture(page, info, "saved-filters", false);
      await page
        .getByRole("button", { name: "Save current filters", exact: true })
        .click();
      const editor = page.getByRole("dialog", {
        name: "Name these filters",
        exact: true,
      });
      await expect(editor).toContainText(
        "Copy the page link to keep table filters and sorting.",
      );
      await editor
        .getByRole("textbox", { name: "Filter name", exact: true })
        .fill("January fare review");
      await capture(page, info, "save-filters", false);
      await page.goto(`/hotspots${query}`);
      const map = page.locator('.map-panel[data-gps-ready="true"]');
      await map.waitFor();
      // The map mount must keep the panel's responsive height.
      expect((await map.boundingBox())?.height).toBeGreaterThanOrEqual(350);
      await expect(
        map.getByRole("button", { name: "Zoom in", exact: true }),
      ).toHaveCSS(
        "background-color",
        await page
          .locator(".wb-card")
          .filter({ has: map })
          .evaluate((card) => getComputedStyle(card).backgroundColor),
      );
      await fitsViewport(page);
      await capture(page, info, "pickup-map");
      expect(errors).toEqual([]);
    });
  }
}

test("loading, empty, and error states retain the workspace layout", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/overview**", async (route) => {
    await pending;
    await route.fulfill({
      json: {
        ...overview,
        summary: { ...overview.summary, trips: 0 },
        daily: [],
        hourly: [],
        zones: [],
      },
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("status").filter({ hasText: "Loading" }),
  ).toBeVisible();
  await capture(page, info, "loading");
  release();
  await expect(
    page.getByText(
      "No pickups here. Try another ZIP code or a wider date range.",
    ),
  ).toBeVisible();
  await capture(page, info, "empty");
  await page.route("**/api/trips**", (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: {
          code: "warehouse_unavailable",
          message:
            "The warehouse is temporarily unavailable. Try again shortly.",
        },
      },
    }),
  );
  await page.goto("/trips");
  await expect(page.getByRole("alert")).toHaveText(
    "The warehouse is temporarily unavailable. Try again shortly.",
  );
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toBeVisible();
  const failure = page.getByRole("region", { name: "Query failed" });
  await failure.getByText("Details").click();
  await expect(failure).toContainText("temporarily unavailable");
  await failure.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(failure).toHaveCount(0);
  await expect(page.getByRole("alert")).toBeVisible();
  await capture(page, info, "error");
});

test.describe("compact record layouts", () => {
  test.use({ hasTouch: true });
  for (const width of [320, 390, 768, 1024]) {
    test(`dates and leading record columns are readable at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/trips${query}`);
      const table = page.getByRole("table", { name: "Matching trips" });
      await expect(table).toHaveAttribute(
        "aria-rowcount",
        String(trips.length + 1),
      );

      const dates = pickupDateTrigger(page);
      const range = dates.getByText(/^Jan 1\s*–\s*31, 2016$/);
      await expectUncovered(dates);
      await expect
        .poll(() =>
          range.evaluate(
            (label) =>
              (label.scrollWidth - label.clientWidth) /
              parseFloat(getComputedStyle(label).fontSize),
          ),
        )
        .toBeLessThan(0.25);

      const row = table
        .getByRole("row")
        .filter({ hasText: trips[0]!.pickup_at });
      const value = row.getByRole("cell", {
        name: width >= 1024 ? "$13.50" : "10001 → 10019",
        exact: true,
      });
      // Check both ends of the text, including the side next to the pinned actions.
      await expect
        .poll(() =>
          value.evaluate((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            const { left, right, top, height } = range.getBoundingClientRect();
            return [left + height / 4, right - height / 4].every((x) =>
              cell.contains(document.elementFromPoint(x, top + height / 2)),
            );
          }),
        )
        .toBe(true);
      await fitsViewport(page);

      // The virtual window can contain fewer rows than the complete result.
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      await expect(
        table.getByRole("cell", { name: trips.at(-1)!.pickup_at, exact: true }),
      ).toBeInViewport();
    });
  }
});
