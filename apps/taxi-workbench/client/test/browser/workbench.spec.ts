import { savedFilterAction } from "./saved-filter-action";
import { expectUncovered } from "./layout";
import { choose } from "./table-select";
import { settledFormDialog } from "./form-dialog";
import { openPickupDateFields } from "./pickup-dates";
import { expect, type Page, test } from "@playwright/test";
import {
  enrichedTrip as trip,
  fixtureContinuation,
  fixtureCursor,
  tripPreviewResponse,
  tripSummaryFor,
} from "../trip-fixture";

const overview = {
  summary: {
    trips: 50,
    revenue: 600,
    avg_fare: 12,
    avg_distance: 3,
    avg_duration: 15,
  },
  daily: [
    { day: "2016-01-01", trips: 20, revenue: 200 },
    { day: "2016-01-02", trips: 30, revenue: 400 },
  ],
  hourly: [
    { hour: 8, revenue: 200, trips: 20, avg_fare: 10 },
    { hour: 18, revenue: 400, trips: 30, avg_fare: 13.33 },
  ],
  zones: [{ zip: "10001", trips: 50, revenue: 600, avg_fare: 12 }],
  queriedAt: "2026-11-14T10:00:00Z",
};
test("overview charts and browser history work through the runtime @webkit", async ({
  page,
}) => {
  await page.route("**/api/overview**", (route) =>
    route.fulfill({ json: overview }),
  );
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse([trip])),
  );
  await page.goto("/?zip=10001");
  await expect(page.getByText("$600", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Trips by pickup date" }),
  ).toBeVisible();
  const daily = page.locator(".daily-chart .wb-chart-frame");
  const dates = daily.getByRole("group", { name: "Trips by pickup date" });
  const firstDay = dates.getByRole("button", { name: /2016-01-01/ });
  await firstDay.click();
  await expect(firstDay).toHaveAttribute("aria-pressed", "true");
  await expect(daily).toHaveCSS("outline-style", "none");
  const day = dates.getByRole("button", { name: /2016-01-02/ });
  await day.press("Enter");
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await expect(day).toHaveCSS("outline-style", "solid");
  await expect(daily).toHaveCSS("outline-style", "none");
  await expect(
    page.getByRole("link", { name: /View 30 trips/ }),
  ).toHaveAttribute("href", "/trips?from=2016-01-02&to=2016-01-02&zip=10001");
  await page.getByRole("tab", { name: "Trips", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Revenue", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("group", { name: "Fare revenue by pickup date" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Fare revenue by pickup hour" }),
  ).toBeVisible();
  await expect(page.getByText("6 pm · $400.00")).toBeVisible();
  await expect(
    page
      .getByRole("group", { name: "Fare revenue by pickup date" })
      .locator("circle")
      .first(),
  ).toHaveAttribute("aria-label", "Jan 1: $200.00");
  await page.getByRole("link", { name: "Records", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Matching trips", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1 trip", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Find by trip ID")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Export/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.goBack();
  await expect(page).toHaveURL("/trips?zip=10001");
  await expect(
    page.getByRole("heading", { name: "Trip records", exact: true }),
  ).toBeVisible();
});

test("Revenue reranks all ZIP codes and peak hours without a new read @webkit", async ({
  page,
}) => {
  let reads = 0;
  const zones = Array.from({ length: 6 }, (_, index) => ({
    zip: String(10001 + index),
    trips: 6 - index,
    revenue: 10 * (index + 1),
    avg_fare: (10 * (index + 1)) / (6 - index),
  }));
  await page.route("**/api/overview**", (route) => {
    reads++;
    return route.fulfill({
      json: {
        ...overview,
        summary: { ...overview.summary, trips: 21, revenue: 210 },
        zones,
        hourly: [
          { hour: 8, trips: 15, revenue: 60, avg_fare: 4 },
          { hour: 18, trips: 6, revenue: 150, avg_fare: 25 },
        ],
      },
    });
  });
  await page.goto("/");
  const table = page.getByRole("table", { name: "Top pickup ZIP codes" });
  await expect(table.getByRole("row").nth(1)).toContainText("10001");
  await expect(page.getByText("8 am · 15 trips")).toBeVisible();
  await page.getByRole("tab", { name: "Revenue" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("10006");
  await expect(table.getByText("10001")).toHaveCount(0);
  await expect(page.getByText("6 pm · $150.00")).toBeVisible();
  await expect(page.getByText("95.2%")).toBeVisible();
  expect(reads).toBe(1);
});

test("chart inspection shows precise values across the plot @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/overview**", (route) =>
    route.fulfill({
      json: {
        ...overview,
        daily: Array.from({ length: 14 }, (_, index) => ({
          day: `2016-01-${String(index + 1).padStart(2, "0")}`,
          trips: 1200 + index,
          revenue: 2300.25 + index,
        })),
        hourly: [
          { hour: 0, revenue: 0, trips: 0, avg_fare: 0 },
          ...overview.hourly,
        ],
      },
    }),
  );
  await page.goto("/");

  const daily = page.locator(".daily-chart .wb-chart-frame");
  const showDay = async (index: number) => {
    const plot = daily.locator(".wb-chart-hit-area");
    await plot.scrollIntoViewIfNeeded();
    const bounds = await plot.boundingBox();
    if (!bounds) throw new Error("Missing daily plot");
    await page.mouse.move(
      bounds.x + Math.max(2, (index / 13) * (bounds.width - 2)),
      bounds.y + bounds.height / 2,
    );
  };
  const dailyTooltip = daily.getByRole("tooltip");
  await showDay(7);
  await expect(dailyTooltip).toHaveText("Jan 8: 1,207");
  await expect(daily.locator(".wb-chart-guide")).toHaveAttribute(
    "visibility",
    "visible",
  );
  await showDay(13);
  await expect(dailyTooltip).toHaveText("Jan 14: 1,213");
  await expect(dailyTooltip).toBeInViewport({ ratio: 0.95 });

  const revenueTab = page.getByRole("tab", { name: "Revenue", exact: true });
  await revenueTab.click();
  await expect(dailyTooltip).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await showDay(7);
  await expect(dailyTooltip).toHaveText("Jan 8: $2,307.25");
  await revenueTab.hover();
  await expect(dailyTooltip).toBeHidden();
  const revenue = page.getByRole("slider", {
    name: "Inspect Fare revenue by pickup date",
  });
  await revenue.focus();
  await expect(dailyTooltip).toHaveText("Jan 1: $2,300.25");
  await page.keyboard.press("ArrowRight");
  await expect(revenue).toHaveAttribute("aria-valuetext", "Jan 2: $2,301.25");
  await expect(dailyTooltip).toHaveText("Jan 2: $2,301.25");
  await expect(daily).toHaveCSS("outline-style", "none");
  const marker = daily.locator(".wb-chart-focus-marker");
  const guide = daily.locator(".wb-chart-guide");
  await expect(marker).toBeVisible();
  await expect(marker).toHaveAttribute("cx", (await guide.getAttribute("x1"))!);
  await showDay(7);
  await expect(dailyTooltip).toHaveText("Jan 8: $2,307.25");
  await expect(revenue).toHaveAttribute("aria-valuetext", "Jan 8: $2,307.25");
  await revenueTab.hover();
  await page.keyboard.press("ArrowLeft");
  await expect(dailyTooltip).toHaveText("Jan 7: $2,306.25");
  await page.keyboard.press("Escape");
  await expect(dailyTooltip).toBeHidden();
  await expect(marker).toBeVisible();
  await page.keyboard.press("Tab");
  const dataSummary = daily.locator("summary");
  await expect(dataSummary).toBeFocused();
  await expect(dataSummary).toHaveCSS("outline-style", "solid");
  await expect(daily).toHaveCSS("outline-style", "none");
  await expect(marker).toBeHidden();

  await revenueTab.focus();
  await page.getByRole("tab", { name: "Trips", exact: true }).click();
  const hourly = page.locator(".wb-chart-frame").filter({
    has: page.getByRole("img", { name: "Trips by pickup hour" }),
  });
  const hourlyPlot = hourly.locator(".wb-chart-hit-area");
  await hourlyPlot.hover({ position: { x: 4, y: 18 } });
  const hourlyTooltip = hourly.getByRole("tooltip");
  await expect(hourlyTooltip).toHaveText("12 am: 0");
  await hourlyTooltip.hover();
  await expect(hourlyTooltip).toHaveText("12 am: 0");
  await page.keyboard.press("Escape");
  await expect(hourlyTooltip).toBeHidden();
  await hourlyPlot.hover({ position: { x: 4, y: 18 } });
  await expect(hourlyTooltip).toHaveText("12 am: 0");
  await page.getByRole("heading", { name: "Trips by pickup hour" }).hover();
  await expect(hourlyTooltip).toBeHidden();
});

test.describe("touch chart inspection", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("tapping a sparse timeline selects the nearest day and dismisses outside the plot @webkit", async ({
    page,
  }) => {
    await page.route("**/api/overview**", (route) =>
      route.fulfill({
        json: {
          ...overview,
          daily: [
            { day: "2016-01-01", trips: 4, revenue: 10 },
            { day: "2016-01-02", trips: 16, revenue: 120 },
            { day: "2016-01-15", trips: 30, revenue: 470 },
          ],
        },
      }),
    );
    await page.goto("/");
    const daily = page.locator(".daily-chart .wb-chart-frame");
    const plot = daily.locator(".wb-chart-hit-area");
    const legend = daily.getByRole("tooltip");
    const slider = daily.getByRole("slider", {
      name: "Inspect Trips by pickup date",
    });
    await plot.scrollIntoViewIfNeeded();
    const bounds = await plot.boundingBox();
    if (!bounds) throw new Error("Missing daily plot");
    const tap = (fraction: number) =>
      page.touchscreen.tap(
        bounds.x + fraction * bounds.width,
        bounds.y + bounds.height / 2,
      );
    await tap(0.15);
    await expect(legend).toHaveText("Jan 2: 16");
    await expect(legend).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuetext", "Jan 2: 16");
    await tap(0.9);
    await expect(legend).toHaveText("Jan 15: 30");
    await page.getByRole("heading", { name: "Trips by pickup date" }).tap();
    await expect(legend).toBeHidden();
  });
});

for (const report of ["overview", "patterns", "trips"]) {
  test(`${report} stops a pending read and retries the same filters @webkit`, async ({
    page,
  }) => {
    const requests: string[] = [];
    const failed = page.waitForEvent("requestfailed", (request) =>
      request.url().includes("/api/" + report),
    );
    await page.route(`**/api/${report}**`, (route) => {
      requests.push(new URL(route.request().url()).search);
      if (requests.length > 1)
        return route.fulfill(
          report === "trips"
            ? tripPreviewResponse([trip])
            : { json: report === "overview" ? overview : [] },
        );
    });
    await page.goto(
      (report === "overview" ? "/" : "/" + report) + "?zip=10001",
    );
    const progress = page.getByRole("region", { name: "Query progress" });
    await expect(progress).toBeVisible();
    await expect(page.locator(".wb-skeleton").first()).toBeVisible();
    await expect(progress.getByRole("timer")).toHaveCount(0);
    await progress.getByRole("button", { name: /Cancel loading/ }).click();
    await expect(progress).toHaveCount(0);
    await expect(page.getByText("Loading cancelled.")).toBeVisible();
    await failed;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(
      page
        .getByText(
          report === "overview"
            ? "$600"
            : report === "trips"
              ? "1 trip"
              : "No pickups here.",
          {
            exact: false,
          },
        )
        .first(),
    ).toBeVisible();
    const search = report === "trips" ? "?zip=10001&sort=newest" : "?zip=10001";
    expect(requests).toEqual([search, search]);
    await expect(page.locator(".wb-skeleton")).toHaveCount(0);
  });
}

test("Overview cancels pending requests when filters change or the route closes", async ({
  page,
}) => {
  const started: Array<string | null> = [];
  const cancelled: Array<string | null> = [];
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/overview")
      cancelled.push(url.searchParams.get("zip"));
  });
  await page.route("**/api/overview**", (route) => {
    const url = new URL(route.request().url());
    started.push(url.searchParams.get("zip"));
    if (started.length > 2) return route.fulfill({ json: overview });
  });
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse([trip])),
  );

  await page.goto("/?zip=10001");
  await expect.poll(() => started).toEqual(["10001"]);
  await page.getByRole("textbox", { name: "Pickup ZIP code" }).fill("10002");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(() => started).toEqual(["10001", "10002"]);
  await expect.poll(() => cancelled).toEqual(["10001"]);

  await page.getByRole("link", { name: "Records", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Trip records" }),
  ).toBeVisible();
  await expect.poll(() => cancelled).toEqual(["10001", "10002"]);
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByText("$600", { exact: true }).first()).toBeVisible();
});

test("Records browses all 10,000 returned rows without growing the table DOM", async ({
  page,
}) => {
  const rows = Array.from({ length: 10_000 }, (_, index) => ({
    ...trip,
    trip_id: `trip-${index}`,
    fare: index,
  }));
  const last = rows.at(-1);
  if (!last) throw new Error("Expected a populated shortlist");
  const requests: Array<string | null> = [];
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-01", to: "2016-02-29", trips: 20_000 },
    }),
  );
  await page.route("**/api/trip-comment-counts**", (route) => {
    const ids: string[] = JSON.parse(
      new URL(route.request().url()).searchParams.get("tripIds") ?? "[]",
    );
    return route.fulfill({
      json: Object.fromEntries(ids.map((id) => [id, 0])),
    });
  });
  await page.route("**/api/trips**", (route) => {
    const url = new URL(route.request().url());
    const from = url.searchParams.get("from");
    requests.push(from);
    expect(url.searchParams.has("cursor")).toBe(false);
    return route.fulfill(
      from ? tripPreviewResponse([last]) : tripPreviewResponse(rows, true),
    );
  });
  await page.goto("/trips?zip=10001");
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(
    page.getByText("10,000 shown · more match", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/More trips match/)).toHaveCount(0);
  await expect.poll(() => table.getByRole("row").count()).toBeLessThan(50);
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const lastFare = table.getByRole("cell", { name: "$9,999.00", exact: true });
  await expect(lastFare).toBeInViewport();
  await expect.poll(() => table.getByRole("row").count()).toBeLessThan(50);
  expect(requests).toEqual([null]);
  const dateFields = await openPickupDateFields(page);
  await dateFields.getByLabel("Pickup start date").fill("2016-01-01");
  await dateFields.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("1 trip", { exact: true })).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(2);
  expect(requests).toEqual([null, "2016-01-01"]);
});

test("Records renders the first JSON page while the next page is still pending", async ({
  page,
}) => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const paths: string[] = [];
  await page.route("**/api/trips**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    if (path === "/api/trips")
      return route.fulfill(tripPreviewResponse([trip], false, fixtureCursor));
    expect(path).toBe(fixtureContinuation);
    await pending;
    return route.fulfill(
      tripPreviewResponse([{ ...trip, trip_id: "second", fare: 37 }]),
    );
  });
  await page.goto("/trips");
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(
    table.getByRole("cell", { name: "$12.00", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1 loaded", { exact: true })).toBeVisible();
  await expect(
    table.getByRole("cell", { name: "$37.00", exact: true }),
  ).toHaveCount(0);
  release();
  await expect(
    table.getByRole("cell", { name: "$37.00", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("2 trips", { exact: true })).toBeVisible();
  expect(paths).toEqual(["/api/trips", fixtureContinuation]);
});

test("one retry reloads incomplete Records and unavailable comment counts", async ({
  page,
}) => {
  const first = tripSummaryFor(trip);
  const other = { ...first, trip_id: "retry-trip", fare: 42 };
  let requests = 0;
  let failCounts = () => {};
  const countFailure = new Promise<void>((resolve) => {
    failCounts = resolve;
  });
  await page.route("**/api/trip-comment-counts**", async (route) => {
    if (requests > 1) return route.fulfill({ json: { [other.trip_id]: 1 } });
    await countFailure;
    return route.fulfill({
      status: 503,
      json: {
        error: {
          code: "lakebase_unavailable",
          message: "Comment counts are temporarily unavailable.",
        },
      },
    });
  });
  await page.route("**/api/trips**", (route) => {
    if (new URL(route.request().url()).pathname === fixtureContinuation) {
      return route.fulfill({
        status: 503,
        json: {
          error: {
            code: "warehouse_unavailable",
            message: "The second trip page is temporarily unavailable.",
          },
        },
      });
    }
    requests++;
    return route.fulfill(
      requests === 1
        ? tripPreviewResponse([first], false, fixtureCursor)
        : tripPreviewResponse([other]),
    );
  });

  await page.goto("/trips");
  const table = page.getByRole("table", { name: "Matching trips" });
  const firstFare = table.getByRole("cell", { name: "$12.00", exact: true });
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /second trip page is temporarily unavailable/i }),
  ).toBeVisible();
  await expect(firstFare).toBeVisible();
  await expect(page.getByText("1 loaded", { exact: true })).toBeVisible();
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  const originalTop = await retry.evaluate(
    (button) => button.getBoundingClientRect().top,
  );
  failCounts();
  await expect(
    page.getByText("Comment counts are temporarily unavailable."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^(Try again|Retry comment counts)$/ }),
  ).toHaveCount(1);
  expect(
    await retry.evaluate((button) => button.getBoundingClientRect().top),
  ).toBe(originalTop);
  await retry.click();
  await expect(
    table.getByRole("cell", { name: "$42.00", exact: true }),
  ).toBeVisible();
  await expect(firstFare).toHaveCount(0);
  await expect(page.getByText("1 trip", { exact: true })).toBeVisible();
  await expect(
    table.getByRole("button", { name: /^1 comment for trip/ }),
  ).toBeVisible();
  expect(requests).toBe(2);
});

test("changing filters cancels a pending Records request", async ({ page }) => {
  let started = false;
  await page.route("**/api/trips**", async (route) => {
    const zip = new URL(route.request().url()).searchParams.get("zip");
    if (zip === "10001") {
      started = true;
      return;
    }
    await route.fulfill(
      tripPreviewResponse([{ ...trip, pickup_zip: zip ?? "10001" }]),
    );
  });
  await page.goto("/trips?zip=10001");
  await expect.poll(() => started).toBe(true);
  const cancelled = page.waitForEvent("requestfailed", (request) => {
    const url = new URL(request.url());
    return (
      url.pathname === "/api/trips" && url.searchParams.get("zip") === "10001"
    );
  });
  await page.getByRole("textbox", { name: "Pickup ZIP code" }).fill("10002");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "10002 → 10019", exact: true }),
  ).toBeVisible();
  await cancelled;
  await expect(
    page.getByRole("cell", { name: "10001 → 10019", exact: true }),
  ).toHaveCount(0);
});

async function openRecords(page: Page) {
  const rows = Array.from({ length: 100 }, (_, index) => ({
    ...trip,
    trip_id: `trip-${index}`,
    pickup_zip: String(10000 + index),
  }));
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse(rows)),
  );
  await page.route("**/api/trip-comment-counts**", (route) =>
    route.fulfill({
      json: Object.fromEntries(rows.map(({ trip_id }) => [trip_id, 0])),
    }),
  );
  await page.goto("/trips");
  const table = page.getByRole("table", { name: "Matching trips" });
  return (zip: string) => table.getByRole("row").filter({ hasText: zip });
}

test("Records scrolls both ways without losing the reader's place at large text sizes @webkit", async ({
  page,
}) => {
  const row = await openRecords(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "32px";
  });
  const first = row("10000");
  await first.hover();
  // Wheel by rows so the same trips should be readable across font metrics.
  const step = await first.evaluate((tr) =>
    Math.round(12 * tr.getBoundingClientRect().height),
  );
  await page.mouse.wheel(0, step);
  await expect(row("10012")).toBeInViewport();
  await page.mouse.wheel(0, step);
  await expect(row("10024")).toBeInViewport();
  await page.mouse.wheel(0, -step);
  await expect(row("10012")).toBeInViewport();
});

test("Records keeps keyboard focus when the focused trip scrolls away @webkit", async ({
  page,
}) => {
  const row = await openRecords(page);
  const comments = row("10000").getByRole("button", { name: /^0 comments/ });
  const details = row("10000").getByRole("button", {
    name: /^Details and comments/,
  });
  await expect(comments).toBeVisible();
  await page.getByRole("button", { name: "Select table cells" }).focus();
  await page.keyboard.press("Tab");
  await expect(comments).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(comments).not.toBeInViewport();
  await expect(comments).toBeFocused();
  await page.keyboard.press("Home");
  await expect(comments).toBeInViewport();
  await expect(comments).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(details).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(comments).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(details).toBeFocused();
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await expect(row("10099")).toBeInViewport();
  await expect(details).toBeFocused();
  await page.keyboard.press("Tab");
  const next = row("10001").getByRole("button", { name: /^0 comments/ });
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport();
});

for (const { name, width, height, count, fontSize } of [
  {
    name: "one trip at a larger text size",
    width: 390,
    height: 700,
    count: 1,
    fontSize: 18,
  },
  {
    name: "a viewport shorter than a full row",
    width: 320,
    height: 150,
    count: 30,
    fontSize: 16,
  },
]) {
  test(`Records row actions are keyboard-reachable with ${name} @webkit`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.route("**/api/trips**", (route) =>
      route.fulfill(
        tripPreviewResponse(
          Array.from({ length: count }, (_, index) => ({
            ...trip,
            trip_id: `trip-${index}`,
          })),
        ),
      ),
    );
    await page.goto("/trips");
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, fontSize);

    const scroller = page.getByRole("region", {
      name: "Scrollable trip records",
    });
    const firstAction = scroller
      .locator('tr[aria-rowindex="2"]')
      .getByRole("button")
      .first();
    await expect(firstAction).toBeAttached();
    await page.getByRole("button", { name: "Select table cells" }).focus();
    await page.keyboard.press("Tab");
    await expect(firstAction).toBeFocused();
    await expect(firstAction).toBeInViewport();
  });
}

test("the saved filters picker supports creation, editing, reloading and deletion", async ({
  page,
}) => {
  const stored: import("@effective-analytics/taxi-contracts/saved-filters").SavedFilter[] =
    [];
  await page.route("**/api/saved-filters**", (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const input =
        request.postDataJSON() as import("@effective-analytics/taxi-contracts/saved-filters").SavedFilterInput;
      expect(input.filters).toEqual({ zip: "10001" });
      const previous = stored.find(
        (savedFilter) => savedFilter.id === input.id,
      );
      expect(input.version).toBe(previous?.version ?? null);
      const saved = {
        ...input,
        version: (input.version ?? 0) + 1,
        pinned: false,
        author: { name: "Alex Kim", email: "alex@example.com" },
        is_owner: true,
        created_at: "2026-11-14T10:00:00Z",
        updated_at: "2026-11-14T10:00:00Z",
      };
      stored.splice(0, stored.length, saved);
      return route.fulfill({ json: saved });
    }
    if (request.method() === "DELETE") {
      expect(new URL(request.url()).searchParams.get("version")).toBe("2");
      stored.splice(0);
      return route.fulfill({ json: { deleted: true } });
    }
    return route.fulfill({ json: { rows: stored, nextCursor: null } });
  });
  await page.goto("/trips?zip=10001");
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  const newSavedFilter = page.getByRole("button", {
    name: "Save current filters",
    exact: true,
  });
  await newSavedFilter.click();
  const creator = await settledFormDialog(page, "Name these filters");
  await expect(creator.getByRole("radio", { name: "Private" })).toBeChecked();
  await expect(
    creator.getByRole("radio", { name: "Shared" }),
  ).toHaveAccessibleDescription(/Only you can edit, pin, or delete/);
  await creator
    .getByRole("textbox", { name: "Filter name", exact: true })
    .fill("Fare review");
  await creator
    .getByRole("textbox", { name: "Finding (optional)", exact: true })
    .fill("Initial finding");
  await creator
    .getByRole("button", { name: "Save filters", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Apply saved filters for Fare review",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("Private", { exact: true })).toBeVisible();
  await expect(page.getByText("by Alex Kim (you)")).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  await savedFilterAction(page, "Fare review", "Edit");
  const editor = await settledFormDialog(page, "Edit saved filters");
  await editor.getByRole("radio", { name: "Private" }).press("ArrowRight");
  await expect(editor.getByRole("radio", { name: "Shared" })).toBeChecked();
  await expect(
    editor.getByTitle(/Only you can edit, pin, or delete/),
  ).toBeVisible();
  await expect(editor).not.toContainText("Only you can edit, pin, or delete");
  await editor
    .getByRole("textbox", { name: "Finding (optional)", exact: true })
    .fill("Updated finding");
  await editor
    .getByRole("button", { name: "Save filters", exact: true })
    .click();
  await expect(
    page.getByText("Updated finding", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Shared", { exact: true })).toBeVisible();
  await expect(page.getByText("by Alex Kim (you)")).toBeVisible();
  await savedFilterAction(page, "Fare review", "Delete");
  await page
    .getByRole("button", { name: "Delete filters", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", {
      name: "Delete these saved filters?",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "No saved filters", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("dialog", { name: "Saved filters", exact: true })
      .getByRole("searchbox"),
  ).toBeVisible();
});

test("modal backdrop dismissal restores the opener and page scrolling @webkit", async ({
  page,
}) => {
  const row = await openRecords(page);
  await expect(row("10000")).toBeInViewport();
  const trigger = page.getByRole("button", {
    name: "Save filters",
    exact: true,
  });

  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "Name these filters",
    exact: true,
  });
  await expect(
    dialog.getByRole("textbox", { name: "Filter name" }),
  ).toBeFocused();
  await page.mouse.move(4, 4);
  await page.mouse.wheel(0, 900);
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(row("10000")).toBeInViewport();
  await page.mouse.wheel(0, 900);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await expect(row("10000")).not.toBeInViewport();
});

test("recovered Genie answers render Markdown safely and copy the generated SQL @webkit", async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === "chromium")
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const reply = {
    conversationId: "conversation",
    messageId: "message",
    text: '**Key finding**\n\n[Reference](https://example.com/report)\n\n[Unsafe](javascript:alert(1))\n\n<img src=x onerror="document.body.dataset.executed=1">',
    queries: [
      {
        sql: "SELECT COUNT(*) FROM samples.nyctaxi.trips",
        description: "Trip count",
        columns: [{ name: "trips", kind: "number" }],
        rows: [["50"]],
        truncated: false,
      },
    ],
  };
  await page.addInitScript(
    (reply) =>
      sessionStorage.setItem(
        "databricks-effect-app.genie.v2",
        JSON.stringify([
          {
            id: "saved-turn",
            question: "Count trips",
            state: "complete",
            reply,
          },
        ]),
      ),
    reply,
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
  const genie = page.getByRole("dialog", { name: "Genie", exact: true });
  await expect(
    genie.locator("strong").filter({ hasText: "Key finding" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Reference", exact: true }),
  ).toHaveAttribute("href", "https://example.com/report");
  await expect(
    page.getByRole("link", { name: "Unsafe", exact: true }),
  ).toHaveCount(0);
  await expect(genie.locator("img")).toHaveCount(0);
  expect(
    await page.evaluate(() => document.body.dataset.executed),
  ).toBeUndefined();
  await genie.getByLabel("Result details", { exact: true }).click();
  await page.getByRole("button", { name: "Copy SQL", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  if (browserName === "chromium")
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      reply.queries[0]?.sql,
    );
});

test("changing the trip sort starts a fresh query and keeps the filters", async ({
  page,
}) => {
  const searches: URLSearchParams[] = [];
  await page.route("**/api/trips**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    searches.push(query);
    return route.fulfill(tripPreviewResponse([trip], true));
  });
  await page.goto("/trips?zip=10001");
  const sort = page.getByRole("button", { name: "Sort order" });
  const preset = page.getByLabel("Default order");
  await expect(
    page.getByText("1 shown · more match", { exact: true }),
  ).toBeVisible();
  await sort.click();
  await expect(preset).toHaveText("Latest pickup");
  await preset.click();
  await expect(page.getByRole("option")).toHaveText([
    "Latest pickup",
    "Highest fare",
    "Longest distance",
  ]);
  await expectUncovered(page.getByRole("listbox"));
  await page.keyboard.press("Escape");
  await choose(preset, "Highest fare");
  await preset.press("Escape");
  await expect(sort).toBeFocused();
  expect(searches).toHaveLength(1);
  const names: Record<string, string> = {
    newest: "Latest pickup",
    fare: "Highest fare",
    distance: "Longest distance",
  };
  let previous = "newest";
  for (const value of ["fare", "distance", "newest"]) {
    await sort.click();
    await expect(preset).toHaveText(names[previous]!);
    await choose(preset, names[value]!);
    expect(searches.at(-1)?.get("sort")).toBe(previous);
    await page.getByRole("button", { name: "Apply sort" }).click();
    await expect(sort).toBeFocused();
    await expect.poll(() => searches.at(-1)?.get("sort")).toBe(value);
    expect(searches.at(-1)?.has("cursor")).toBe(false);
    expect(searches.at(-1)?.get("zip")).toBe("10001");
    previous = value;
  }
  await sort.click();
  await choose(preset, "Longest distance");
  await page.getByRole("button", { name: "Add sort" }).click();
  await choose(page.getByLabel("Sort column 1"), "Fare");
  await choose(page.getByLabel("Direction 1"), "Lowest first");
  await page.getByRole("button", { name: "Apply sort" }).click();
  await expect.poll(() => searches.at(-1)?.get("sort")).toBe("distance");
  const preview = new URL(page.url()).searchParams.get("preview");
  expect(JSON.parse(preview!).sorts).toEqual([
    { field: "fare", direction: "asc" },
  ]);
  expect(searches.at(-1)?.has("refine")).toBe(false);
});

test("trip inspector shows recorded endpoints, payment and the full charge", async ({
  page,
}) => {
  const summary = tripSummaryFor(trip);
  const requestedDetails: Array<string | null> = [];
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse([summary])),
  );
  await page.route(
    (url) => url.pathname === "/api/trip-details",
    (route) => {
      requestedDetails.push(
        new URL(route.request().url()).searchParams.get("tripId"),
      );
      return route.fulfill({ json: trip });
    },
  );
  await page.route("**/api/trip-comments**", (route) =>
    route.fulfill({ json: { rows: [], nextCursor: null } }),
  );
  await page.goto("/trips");
  const open = page.getByRole("button", {
    name: /^Details and comments for trip/,
  });
  await expect(open).toBeVisible();
  expect(requestedDetails).toEqual([]);
  await open.click();
  const panel = page.getByRole("dialog", {
    name: "Record details",
    exact: true,
  });
  await expect(panel.getByText("Cash", { exact: true })).toBeVisible();
  expect(requestedDetails).toEqual([summary.trip_id]);
  await expect(panel.getByText("$15.80", { exact: true })).toBeVisible();
  await panel.locator("summary").filter({ hasText: "Source details" }).click();
  await expect(
    panel.getByText("40.75000, -73.99000", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("40.76000, -73.98000", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("yellow_tripdata_2016-01.csv.gz", { exact: true }),
  ).toBeVisible();
});

test("cancelling a remote sort restores the original records and URL @webkit", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("**/api/trips**", (route) => {
    const sort = new URL(route.request().url()).searchParams.get("sort")!;
    requests.push(sort);
    if (sort === "newest") return route.fulfill(tripPreviewResponse([trip]));
  });
  await page.goto("/trips?zip=10001");
  await expect(page.getByText("1 trip", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sort order" }).click();
  await choose(page.getByLabel("Default order"), "Highest fare");
  await page.getByRole("button", { name: "Apply sort" }).click();
  await expect(page.getByText("Showing previous order")).toBeVisible();
  await expect(page.locator(".trip-records tbody")).toContainText(
    trip.pickup_at,
  );
  await page
    .getByRole("button", { name: "Cancel loading trip records" })
    .click();
  await expect(page.getByText("1 trip", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/zip=10001/);
  await expect(page).not.toHaveURL(/sort=fare/);
  expect(requests).toEqual(["newest", "fare"]);
});

test("mobile progress delays the timer, offers slow-query guidance and clears on navigation @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.clock.install();
  await page.route("**/api/overview**", () => {});
  await page.route("**/api/patterns**", (route) => route.fulfill({ json: [] }));
  await page.goto("/");
  const notice = page.getByRole("region", { name: "Query progress" });
  await expect(notice).toBeVisible();
  await expect(page.locator(".wb-skeleton").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(notice.getByRole("timer")).toHaveCount(0);
  await page.clock.fastForward(6000);
  await expect(notice.getByRole("timer")).toBeVisible();
  await page.clock.fastForward(25000);
  await expect(notice.getByText(/Taking longer/)).toBeVisible();
  await expect(notice).toBeInViewport({ ratio: 1 });
  await page.goto("/patterns");
  await expect(page.getByText(/No pickups here/)).toBeVisible();
  await expect(notice).toHaveCount(0);
});
