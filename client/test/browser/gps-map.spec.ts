import { expect, test } from "@playwright/test";
import { dataKey } from "../../src/features/gps/model";
import { gpsFixture } from "../gps-fixture";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-01", to: "2016-02-29", trips: 100 },
    }),
  );
  await page.route("**/api/trip-map**", (route) =>
    route.fulfill({
      json: gpsFixture(
        new URL(route.request().url()).searchParams.get("endpoint") ===
          "dropoff"
          ? "dropoff"
          : "pickup",
      ),
    }),
  );
});
const ready = async (
  page: import("@playwright/test").Page,
  endpoint = "pickups",
  query = "",
) => {
  const map = page.getByRole("region", {
    name: `GPS ${endpoint} density map`,
    exact: true,
  });
  await expect(map).toHaveAttribute("data-gps-ready", "true");
  await expect(map).toHaveAttribute(
    "data-gps-key",
    dataKey(query, endpoint === "pickups" ? "pickup" : "dropoff"),
  );
  return map;
};

test("GPS map selects areas by keyboard and pointer and switches endpoints without replacing the camera", async ({
  page,
}) => {
  await page.goto("/trip-map");
  const map = await ready(page);
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(
    navigation.getByRole("link", { name: "Trip map", exact: true }),
  ).toHaveCount(1);
  const canvas = await map.locator("canvas").first().elementHandle();
  const area = page.getByRole("button", {
    name: "Area 1, 60 pickups",
    exact: true,
  });
  await area.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Selected area", exact: true }),
  ).toBeVisible();
  await expect(area).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("$11.25", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await ready(page);
  const bounds = await map.boundingBox();
  if (!bounds) throw new Error("Missing GPS map");
  // Selection eases the camera; keep hovering until the selected cell settles.
  await expect(async () => {
    await page.mouse.move(
      bounds.x + bounds.width / 2 + 1,
      bounds.y + bounds.height / 2,
    );
    await page.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await expect(page.locator(".gps-tooltip")).toContainText("60 pickups", {
      timeout: 500,
    });
  }).toPass();
  await page.mouse.click(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await expect(
    page.getByRole("heading", { name: "Selected area", exact: true }),
  ).toBeVisible();
  const pickups = page.getByRole("radio", { name: "Pickups", exact: true });
  await pickups.focus();
  await page.keyboard.press("ArrowRight");
  await ready(page, "drop-offs");
  await expect(
    page.getByRole("radio", { name: "Drop-offs", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  expect(await canvas?.evaluate((element) => element.isConnected)).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Selected area", exact: true }),
  ).toHaveCount(0);
});

test("outline mode keeps hexagon interiors interactive without replacing the map", async ({
  page,
}) => {
  await page.goto("/trip-map");
  const map = await ready(page);
  const canvas = await map.locator("canvas").first().elementHandle();
  const toggle = page.getByRole("button", { name: "Show density" });
  const legend = page.getByText("Fewer", { exact: false });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(legend).toBeVisible();
  await toggle.focus();
  const tooltip = page.getByRole("tooltip", { name: "Show hexagon outlines" });
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("tooltip", { name: "Show density colors" }),
  ).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(legend).toHaveCount(0);
  await ready(page);
  await expect(map.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  await page.getByRole("button", { name: "Area 1, 60 pickups" }).click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await ready(page);
  const bounds = await map.boundingBox();
  if (!bounds) throw new Error("Missing GPS map");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await expect(async () => {
    await page.mouse.move(x + 1, y);
    await page.mouse.move(x, y);
    await expect(page.locator(".gps-tooltip")).toContainText("60 pickups", {
      timeout: 500,
    });
  }).toPass();
  await page.mouse.click(x, y);
  await expect(
    page.getByRole("heading", { name: "Selected area" }),
  ).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(legend).toBeVisible();
  await ready(page);
  expect(await canvas.evaluate((element) => element.isConnected)).toBe(true);
});

test("date and pickup ZIP filters refresh drop-offs while keeping the map and clearing the selection", async ({
  page,
}) => {
  let release = () => {};
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/trip-map**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("zip")) await response;
    await route.fallback();
  });
  await page.goto("/trip-map");
  await ready(page);
  const dropoffs = page.getByRole("radio", { name: "Drop-offs", exact: true });
  await dropoffs.click();
  const map = await ready(page, "drop-offs");
  const canvas = await map.locator("canvas").first().elementHandle();
  const area = page.getByRole("button", {
    name: "Area 1, 60 drop-offs",
    exact: true,
  });
  await area.click();
  const selected = page.getByRole("heading", {
    name: "Selected area",
    exact: true,
  });
  await expect(selected).toBeVisible();
  const genieScope = page.getByRole("region", {
    name: "Explore view for your next question",
  });
  await page
    .getByRole("button", { name: "Ask Genie about trip hotspots", exact: true })
    .click();
  await expect(genieScope).toContainText(
    "Displayed data and applied filters included.",
  );
  const closeGenie = page.getByRole("button", {
    name: "Close Genie",
    exact: true,
  });
  await closeGenie.click();
  await page
    .getByLabel("Pickup start date", { exact: true })
    .fill("2016-01-10");
  await page.getByLabel("Pickup end date", { exact: true }).fill("2016-01-10");
  await page.getByLabel("Pickup ZIP code", { exact: true }).fill("10001");
  const query = "from=2016-01-10&to=2016-01-10&zip=10001";
  try {
    const [request] = await Promise.all([
      page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname === "/api/trip-map" && url.searchParams.has("zip");
      }),
      page.getByRole("button", { name: "Apply", exact: true }).click(),
    ]);
    await expect(page).toHaveURL(`/trip-map?${query}`);
    expect(await canvas.evaluate((element) => element.isConnected)).toBe(true);
    await expect(dropoffs).toHaveAttribute("aria-checked", "true");
    expect(Object.fromEntries(new URL(request.url()).searchParams)).toEqual({
      from: "2016-01-10",
      to: "2016-01-10",
      zip: "10001",
      endpoint: "dropoff",
    });
    const updatingMap = page.locator("#gps-density-map");
    await expect(updatingMap).toHaveAttribute("data-gps-ready", "false");
    await expect(updatingMap).toHaveAttribute("inert", "");
    await expect(selected).toHaveCount(0);
    await expect(area).toHaveCount(0);

    await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
    await expect(genieScope).toContainText("GPS drop-offs");
    await expect(genieScope).toContainText("Pickup ZIP 10001");
    await expect(genieScope).not.toContainText("Displayed data");
    await expect(
      genieScope.getByRole("button", { name: "Use whole page" }),
    ).toHaveCount(0);
    await closeGenie.click();
  } finally {
    release();
  }
  await ready(page, "drop-offs", query);
  expect(await canvas.evaluate((element) => element.isConnected)).toBe(true);
  await expect(area).toHaveAttribute("aria-pressed", "false");
});

test("GPS service failure offers retry and the empty result keeps the map usable", async ({
  page,
}) => {
  let fail = true;
  await page.route("**/api/trip-map**", (route) =>
    route.fulfill(
      fail
        ? {
            status: 503,
            json: {
              error: {
                code: "warehouse_unavailable",
                message: "GPS data is temporarily unavailable",
              },
            },
          }
        : {
            json: {
              ...gpsFixture(),
              cells: [],
              locatedTrips: 0,
              shownTrips: 0,
              totalCells: 0,
            },
          },
    ),
  );
  await page.goto("/trip-map");
  await expect(
    page.getByText("GPS data is temporarily unavailable", { exact: false }),
  ).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await ready(page);
  await expect(
    page.getByText("No recorded GPS locations match these filters.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("selected GPS area reaches Genie with the correct endpoint and coverage", async ({
  page,
}) => {
  await page.goto("/trip-map");
  await ready(page);
  await page
    .getByRole("button", { name: "Area 1, 60 pickups", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Ask Genie about trip hotspots", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Ask a question about taxi data" }),
  ).toHaveValue(
    "Explain the spatial pattern and the selected area, including any limits of this map.",
  );
  await expect(
    page.getByText("GPS pickups", { exact: true }).first(),
  ).toBeVisible();
});

for (const width of [390, 1440])
  test(`Map fits ${width}px in light and dark themes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/trip-map");
    await ready(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width < 768)
      await page
        .getByRole("button", { name: "Open navigation", exact: true })
        .click();
    await page
      .getByRole("button", { name: "Theme: System", exact: true })
      .click();
    await page
      .getByRole("menuitemradio", { name: "Dark", exact: true })
      .click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    if (width < 768)
      await page
        .getByRole("button", { name: "Close navigation", exact: true })
        .click();
    await ready(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });

test("picking the second map cell selects its own identity and tooltip", async ({
  page,
}) => {
  await page.goto("/trip-map");
  const map = await ready(page);
  const second = page.getByRole("button", {
    name: "Area 2, 20 pickups",
    exact: true,
  });
  await second.click();
  await expect(page.getByText("$13.00", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await ready(page);
  const bounds = await map.boundingBox();
  if (!bounds) throw new Error("Missing GPS map");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await expect(async () => {
    await page.mouse.move(x + 1, y);
    await page.mouse.move(x, y);
    await expect(page.locator(".gps-tooltip")).toContainText("20 pickups", {
      timeout: 500,
    });
  }).toPass();
  await page.mouse.click(x, y);
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("$13.00", { exact: true })).toBeVisible();
});

test("unmounting during a map request discards it and a remount can load again", async ({
  page,
}) => {
  let release = () => {};
  let started = () => {};
  const pending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  await page.route("**/api/trip-map**", async (route) => {
    if (first) {
      first = false;
      started();
      await gate;
    }
    await route.fulfill({ json: gpsFixture() });
  });
  await page.goto("/trip-map");
  await pending;
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Trip explorer", exact: true }).click();
  release();
  await nav.getByRole("link", { name: "Trip map", exact: true }).click();
  await ready(page);
  await expect(
    page.getByRole("button", { name: "Area 1, 60 pickups", exact: true }),
  ).toBeVisible();
});
