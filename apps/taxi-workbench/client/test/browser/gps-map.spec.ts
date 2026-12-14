import { fitsViewport } from "./layout";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { gpsFixture } from "../gps-fixture";
import { openPickupDateFields } from "./pickup-dates";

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
  await page.route("**/api/hotspots**", (route) =>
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
const ready = async (page: Page, endpoint = "pickups") => {
  const map = page.getByRole("region", {
    name: `GPS ${endpoint} density map`,
    exact: true,
  });
  // WebGL startup shares the test budget. Wait for the first interactive frame.
  await map.and(page.locator('[data-gps-ready="true"]')).waitFor();
  return map;
};

async function clickCenteredArea(page: Page, map: Locator, tooltip: string) {
  const bounds = await map.boundingBox();
  if (!bounds) throw new Error("Missing GPS map");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  // Selection eases the camera; keep hovering until the selected cell settles.
  await expect(async () => {
    await page.mouse.move(x + 1, y);
    await page.mouse.move(x, y);
    await expect(map.getByText(tooltip, { exact: false })).toBeVisible({
      timeout: 500,
    });
  }).toPass({ timeout: 5000 });
  await page.mouse.click(x, y);
}

test("the map requests data only after the invalid ZIP is cleared", async ({
  page,
}) => {
  const requests: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/hotspots") requests.push(url);
  });
  await page.goto("/hotspots?zip=invalid");
  await expect(
    page.getByRole("heading", { name: "Invalid pickup filters" }),
  ).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.getByRole("link", { name: "Clear invalid filters" }).click();
  await expect(page).toHaveURL("/hotspots");
  await ready(page);
  await expect(
    page.getByRole("button", { name: "Area 1, 60 pickups" }),
  ).toBeVisible();
  expect(requests.map((url) => url.searchParams.get("zip"))).toEqual([null]);
});

test("GPS map selects areas by keyboard and pointer and keeps the same area centered when switching endpoints @webkit", async ({
  page,
}) => {
  await page.goto("/hotspots");
  const map = await ready(page);
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(
    navigation.getByRole("link", { name: "Hotspots", exact: true }),
  ).toHaveCount(1);
  const area = page.getByRole("button", {
    name: "Area 1, 60 pickups",
    exact: true,
  });
  const selected = page.getByRole("heading", {
    name: "Selected area",
    exact: true,
  });
  const clear = page.getByRole("button", { name: "Clear", exact: true });
  await area.focus();
  await page.keyboard.press("Enter");
  await expect(selected).toBeVisible();
  await expect(area).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("$11.25", { exact: true })).toBeVisible();
  await clear.click();
  await expect(selected).toHaveCount(0);
  await ready(page);
  await clickCenteredArea(page, map, "60 pickups");
  await expect(selected).toBeVisible();
  await expect(area).toHaveAttribute("aria-pressed", "true");

  const second = page.getByRole("button", {
    name: "Area 2, 20 pickups",
    exact: true,
  });
  await second.click();
  await expect(page.getByText("$13.00", { exact: true })).toBeVisible();
  const pickups = page.getByRole("radio", { name: "Pickups", exact: true });
  const dropoffs = page.getByRole("radio", { name: "Drop-offs", exact: true });
  await expect(pickups).toBeChecked();
  await pickups.focus();
  await page.keyboard.press("ArrowRight");
  const updated = await ready(page, "drop-offs");
  await expect(dropoffs).toBeChecked();
  await expect(selected).toHaveCount(0);
  await clickCenteredArea(page, updated, "20 drop-offs");
  await expect(
    page.getByRole("button", { name: "Area 2, 20 drop-offs" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("outline mode keeps hexagon interiors interactive @webkit", async ({
  page,
}) => {
  await page.goto("/hotspots");
  const map = await ready(page);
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
  await clickCenteredArea(page, map, "60 pickups");
  await expect(
    page.getByRole("heading", { name: "Selected area" }),
  ).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(legend).toBeVisible();
  await ready(page);
});

test("date and pickup ZIP filters refresh drop-offs and clear the selection @webkit", async ({
  page,
}) => {
  let release = () => {};
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/hotspots**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("zip")) await response;
    await route.fallback();
  });
  await page.goto("/hotspots");
  await ready(page);
  const dropoffs = page.getByRole("radio", { name: "Drop-offs", exact: true });
  await dropoffs.click();
  const map = await ready(page, "drop-offs");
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
    name: "Context for your next question",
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
  const dateFields = await openPickupDateFields(page);
  await dateFields.getByLabel("Pickup start date").fill("2016-01-10");
  await dateFields.getByLabel("Pickup end date").fill("2016-01-10");
  await dateFields.getByRole("button", { name: "Done" }).click();
  await page.getByLabel("Pickup ZIP code", { exact: true }).fill("10001");
  const query = "from=2016-01-10&to=2016-01-10&zip=10001";
  const loading = page.locator(".map-loading .wb-skeleton");
  try {
    const [request] = await Promise.all([
      page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname === "/api/hotspots" && url.searchParams.has("zip");
      }),
      page.getByRole("button", { name: "Apply", exact: true }).click(),
    ]);
    await expect(page).toHaveURL(`/hotspots?${query}`);
    await expect(dropoffs).toHaveAttribute("aria-checked", "true");
    expect(Object.fromEntries(new URL(request.url()).searchParams)).toEqual({
      from: "2016-01-10",
      to: "2016-01-10",
      zip: "10001",
      endpoint: "dropoff",
    });
    await expect(map).toHaveAttribute("aria-busy", "true");
    await expect(loading).toBeVisible();
    await expect(selected).toHaveCount(0);
    await expect(area).toHaveCount(0);

    await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
    await expect(genieScope).toContainText("Drop-off hotspots");
    await expect(genieScope).toContainText("Pickup ZIP 10001");
    await expect(genieScope).not.toContainText("Displayed data");
    await expect(
      genieScope.getByRole("button", { name: "Use whole page" }),
    ).toHaveCount(0);
    await closeGenie.click();
  } finally {
    release();
  }
  await ready(page, "drop-offs");
  await expect(loading).toHaveCount(0);
  await expect(area).toHaveAttribute("aria-pressed", "false");
});

test("GPS service failure offers retry and the empty result keeps the map usable", async ({
  page,
}) => {
  let fail = true;
  await page.route("**/api/hotspots**", (route) =>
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
  await page.goto("/hotspots");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "GPS data is temporarily unavailable" }),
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
  await page.goto("/hotspots");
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
    page
      .getByRole("region", { name: "Context for your next question" })
      .getByText(/^Pickup hotspots · /),
  ).toBeVisible();
});

for (const width of [390, 1440])
  test(`Map fits ${width}px in light and dark themes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/hotspots");
    await ready(page);
    const html = page.locator("html");
    await expect(html).not.toHaveClass(/dark/);
    await fitsViewport(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html).toHaveClass(/dark/);
    await ready(page);
    await fitsViewport(page);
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
  await page.route("**/api/hotspots**", async (route) => {
    if (first) {
      first = false;
      started();
      await gate;
    }
    await route.fulfill({ json: gpsFixture() });
  });
  await page.goto("/hotspots");
  await pending;
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Records", exact: true }).click();
  release();
  await nav.getByRole("link", { name: "Hotspots", exact: true }).click();
  await ready(page);
  await expect(
    page.getByRole("button", { name: "Area 1, 60 pickups", exact: true }),
  ).toBeVisible();
});

test("the historical atlas shares time and route across perspectives @webkit", async ({
  page,
}) => {
  await page.goto("/hotspots?zip=10001");
  const gpsFilters = page.getByLabel("Pickup ZIP code", { exact: true });
  await expect(gpsFilters).toHaveValue("10001");
  await page.getByRole("link", { name: "Atlas", exact: true }).click();
  await expect(page).toHaveURL("/atlas?zip=10001");
  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  await expect(
    sidebar
      .getByRole("group", { name: "Maps" })
      .getByRole("link", { name: "Atlas" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    sidebar
      .getByRole("group", { name: "Maps" })
      .getByRole("link", { name: "Hotspots" }),
  ).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await expect(gpsFilters).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask Genie" })).toHaveCount(0);
  const atlas = page.locator(".taxi-atlas");
  await expect(atlas.getByRole("img")).toHaveAccessibleName(/Taxi tides/);
  await atlas.getByRole("radio", { name: "Elastic city" }).check();
  await expect(atlas.locator("output")).toContainText("56.9 min");
  await atlas.getByRole("slider").fill("1");
  await expect(atlas.locator("output")).toContainText("27.6 min");
  await atlas.getByRole("radio", { name: "Rivers of light" }).check();
  await expect(atlas.getByRole("img")).toHaveAccessibleName(
    /03:00.*JFK Airport.*635 trips/,
  );
  await atlas.getByRole("button", { name: "Play" }).click();
  await atlas.getByRole("button", { name: "Pause" }).click();
  const from = atlas.getByRole("combobox", { name: /^From:/ });
  const to = atlas.getByRole("combobox", { name: /^To:/ });
  await from.press("Enter");
  await page.getByRole("option", { name: "JFK Airport", exact: true }).click();
  await expect(from).toHaveText("JFK Airport");
  await expect(to).toHaveText("Midtown Center");
  await to.press("Enter");
  const search = page.getByRole("combobox", { name: "Find a taxi zone" });
  await expect(search).toBeFocused();
  await search.fill("Midtown North");
  await expect(
    page.getByRole("option", { name: "Midtown North", exact: true }),
  ).toBeVisible();
  await search.press("Enter");
  await expect(to).toBeFocused();
  await expect(to).toHaveText("Midtown North");
  await to.press("Enter");
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(to).toBeFocused();
  await expect(atlas.locator("output")).toContainText(
    "JFK Airport → Midtown North",
  );
  await page.reload();
  await expect(atlas.getByRole("img")).toHaveAccessibleName(/Taxi tides/);
  await page.getByRole("link", { name: "Hotspots" }).click();
  await expect(page).toHaveURL("/hotspots?zip=10001");
  await expect(gpsFilters).toHaveValue("10001");
  await ready(page);
});

test("the Atlas route fits long names and opens a bottom picker on mobile @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/atlas");
  const atlas = page.locator(".taxi-atlas");
  const from = atlas.getByRole("combobox", { name: /^From:/ });
  const to = atlas.getByRole("combobox", { name: /^To:/ });
  await expect(to).toHaveCount(0);
  await atlas.getByRole("radio", { name: "Rivers of light" }).click();

  const search = page.getByRole("combobox", { name: "Find a taxi zone" });
  await from.click();
  await search.fill("Times Sq");
  await page
    .getByRole("option", { name: "Times Sq/Theatre District", exact: true })
    .click();
  await to.click();
  const picker = page.getByRole("dialog", { name: "Choose a destination" });
  await expect(picker).toBeVisible();
  const bounds = await picker.boundingBox();
  expect(bounds?.width).toBeGreaterThan(350);
  expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeGreaterThan(880);

  await search.fill("no matching taxi location");
  await expect(picker.getByRole("status")).toHaveText(
    "No matching taxi zones.",
  );
  await search.fill("Upper East Side North");
  await page
    .getByRole("option", { name: "Upper East Side North", exact: true })
    .click();
  await expect(to).toHaveText("Upper East Side North");
  const route = atlas.getByRole("group", { name: "Selected route" });
  const perspectives = atlas.getByRole("radiogroup", { name: "Perspective" });
  await expect(route).toHaveCSS(
    "background-color",
    await perspectives.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  );
  await expect(route).toContainText("Times Sq/Theatre District");
  await expect
    .poll(() =>
      route
        .locator(".atlas-zone > button > span")
        .evaluateAll(
          (spans) =>
            spans.length === 2 &&
            spans.every((span) => span.scrollWidth <= span.clientWidth),
        ),
    )
    .toBe(true);
  await atlas.getByRole("radio", { name: "Taxi tides" }).click();
  await expect(to).toHaveCount(0);
  await atlas.getByRole("radio", { name: "Rivers of light" }).click();
  await expect(to).toHaveText("Upper East Side North");
});

test("atlas follows the chart accent and repaints on theme changes @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/hotspots");
  await page.addStyleTag({
    content:
      "html[data-analytics-ui] { --wb-chart-color: light-dark(#3b5469, #9dbbcc); }",
  });
  await page.getByRole("button", { name: "Open navigation" }).click();
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation
    .getByRole("group", { name: "Maps" })
    .getByRole("link", { name: "Atlas", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeVisible();
  const atlas = page.locator(".taxi-atlas");
  await atlas.getByRole("radio", { name: "Elastic city" }).check();
  const countPixels = (color: number[]) =>
    atlas.locator("canvas").evaluate((canvas, expected) => {
      if (!(canvas instanceof HTMLCanvasElement))
        throw new Error("Missing atlas canvas");
      const pixels = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (
          pixels[i] === expected[0] &&
          pixels[i + 1] === expected[1] &&
          pixels[i + 2] === expected[2] &&
          pixels[i + 3] === 255
        )
          count++;
      return count;
    }, color);
  await expect.poll(() => countPixels([59, 84, 105])).toBeGreaterThan(50);
  await fitsViewport(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => countPixels([157, 187, 204])).toBeGreaterThan(50);
  await fitsViewport(page);
});

test("Atlas Play and Pause govern both the timeline and the river animation @webkit", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/atlas");
  const atlas = page.locator(".taxi-atlas");
  await atlas.getByRole("radio", { name: "Rivers of light" }).check();

  const canvas = atlas.locator("canvas");
  const changesBetweenFrames = () =>
    canvas.evaluate(async (node) => {
      if (!(node instanceof HTMLCanvasElement))
        throw new Error("Missing atlas canvas");
      const nextFrame = () => new Promise(requestAnimationFrame);
      await nextFrame();
      await nextFrame();
      const before = node.toDataURL();
      for (let frame = 0; frame < 5; frame++) await nextFrame();
      return node.toDataURL() !== before;
    });
  const slider = atlas.getByRole("slider", { name: "Time of day" });
  const play = atlas.getByRole("button", { name: "Play", exact: true });
  const pause = atlas.getByRole("button", { name: "Pause", exact: true });
  await slider.click();
  await expect(slider).toHaveCSS("outline-style", "none");
  await slider.fill("5");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("6");
  await expect(slider).toBeFocused();
  await expect(slider).toHaveCSS("outline-style", "solid");
  await slider.fill("5");
  await expect(play.locator("svg")).toHaveCount(1);
  await expect.poll(changesBetweenFrames).toBe(false);

  await play.click();
  await expect(pause.locator("svg")).toHaveCount(1);
  await expect.poll(changesBetweenFrames).toBe(true);
  await expect(slider).toHaveValue("6");
  await pause.click();
  await expect(play).toBeVisible();
  await expect.poll(changesBetweenFrames).toBe(false);
  await expect(slider).toHaveValue("6");
});

test("Atlas reports canvas failure locally and can retry @webkit", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const getContext = Reflect.get(
      HTMLCanvasElement.prototype,
      "getContext",
    ) as typeof HTMLCanvasElement.prototype.getContext;
    let fail = true;
    HTMLCanvasElement.prototype.getContext = new Proxy(getContext, {
      apply(target, canvas: HTMLCanvasElement, args: unknown[]) {
        if (fail && canvas.getAttribute("role") === "img" && args[0] === "2d") {
          fail = false;
          return null;
        }
        return Reflect.apply(target, canvas, args);
      },
    });
  });
  await page.goto("/atlas");
  await expect(page.getByRole("alert")).toContainText(
    "Unable to draw the atlas.",
  );
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation.getByRole("link", { name: "Atlas" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.locator(".taxi-atlas").getByRole("img"),
  ).toHaveAccessibleName(/Taxi tides/);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("sidebar groups keep link order and the active page in every layout @webkit", async ({
  page,
}) => {
  await page.goto("/atlas");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const groups = nav.getByRole("group");
  const labels = ["Data", "Maps", "Jobs"];
  const links = [
    "Overview",
    "Records",
    "Patterns",
    "Hotspots",
    "Atlas",
    "Analysis runs",
  ];
  async function expectNavigation() {
    await expect(groups).toHaveCount(labels.length);
    for (const [index, label] of labels.entries())
      await expect(groups.nth(index)).toHaveAccessibleName(label);
    const groupLinks = groups.getByRole("link");
    await expect(groupLinks).toHaveCount(links.length);
    for (const [index, name] of links.entries())
      await expect(groupLinks.nth(index)).toHaveAccessibleName(name);
    await expect(groups.getByRole("link", { name: "Atlas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  await expectNavigation();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expectNavigation();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expectNavigation();
});

test("cancelling the hotspot read unmounts the map and retry keeps the ZIP @webkit", async ({
  page,
}) => {
  let requests = 0;
  await page.route("**/api/hotspots**", (route) => {
    expect(new URL(route.request().url()).searchParams.get("zip")).toBe(
      "10001",
    );
    if (++requests > 1) return route.fulfill({ json: gpsFixture("pickup") });
  });
  const aborted = page.waitForEvent("requestfailed", (request) =>
    request.url().includes("/api/hotspots"),
  );
  await page.goto("/hotspots?zip=10001");
  await expect.poll(() => requests).toBe(1);
  await page
    .getByRole("button", { name: "Cancel loading pickup hotspots" })
    .click();
  await aborted;
  await expect(page.locator("#gps-density-map")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await ready(page);
  expect(requests).toBe(2);
});
