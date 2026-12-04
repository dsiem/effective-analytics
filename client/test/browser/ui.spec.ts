import { tripPreviewResponse } from "../trip-fixture";
import { expect, test } from "@playwright/test";

const trip = {
  trip_id: "stable-trip",
  pickup_at: "2016-01-01 10:00:00",
  dropoff_at: "2016-01-01 10:15:00",
  pickup_zip: "10001",
  dropoff_zip: "10019",
  distance: 3,
  fare: 12,
  duration: 15,
};

test("compact Records shows trip details and a sort menu within a phone viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/trip-comment-counts**", (route) =>
    route.fulfill({ json: { [trip.trip_id]: 0 } }),
  );
  await page.route("**/api/trips**", async (route) => {
    const sort = new URL(route.request().url()).searchParams.get("sort");
    if (sort === "fare") await pending;
    return route.fulfill(tripPreviewResponse([trip]));
  });
  await page.goto("/trips");
  const table = page.getByRole("table", {
    name: "Matching trips",
    exact: true,
  });
  await expect(table.getByRole("row").last().getByRole("cell")).toHaveText([
    trip.pickup_at,
    "10001 → 10019",
    trip.dropoff_at,
    "3.00 mi",
    "15.0 min",
    "$12.00",
    "0",
  ]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveCount(0);
  const trigger = page.getByRole("button", { name: /^Sort trips/ });
  await expect(trigger).toHaveAccessibleName(
    "Sort trips, currently Latest pickup",
  );
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(
    menu.getByRole("menuitemradio", { name: "Latest pickup", checked: true }),
  ).toBeVisible();
  const bounds = await menu.boundingBox();
  if (!bounds) throw new Error("Sort menu has no visible bounds");
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await menu.getByRole("menuitemradio", { name: "Highest fare" }).click();
  await expect(menu).toBeHidden();
  await expect(trigger).toHaveAccessibleName(
    "Sort trips, currently Highest fare",
  );
  await expect(trigger).toBeFocused();
  finish();
  const inspect = table.getByRole("button", { name: /^Details and comments/ });
  await inspect.click();
  await expect(
    page
      .getByRole("dialog", { name: "Record details" })
      .getByRole("heading", { name: "Record details" }),
  ).toBeVisible();
});

test("mobile trip records scroll with the page and keep Comments pinned while scrolling across columns", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const rows = Array.from({ length: 40 }, (_, index) => ({
    ...trip,
    trip_id: `trip-${index}`,
    duration: index + 15,
  }));
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse(rows)),
  );
  await page.goto("/trips");

  const scroll = page.getByRole("region", { name: "Scrollable trip records" });
  const table = scroll.getByRole("table", { name: "Matching trips" });
  const headers = table.getByRole("columnheader");
  const desktopColumns = [
    "Pickup time",
    "Route · ZIP codes",
    "Drop-off time",
    "Distance",
    "Duration",
    "Fare",
    "Comments",
  ];
  await expect(headers).toHaveText(desktopColumns);
  const comments = table.getByRole("columnheader", { name: "Comments" });
  const shadowCount = () =>
    comments.evaluate(
      (header) => getComputedStyle(header).boxShadow.match(/rgba?\(/g)?.length,
    );
  await expect.poll(shadowCount).toBe(2);
  const initial = await comments.boundingBox();
  if (!initial) throw new Error("No visible trip actions header cell");
  await comments.hover();
  await page.mouse.wheel(1000, 0);
  await expect.poll(shadowCount).toBe(1);
  const pinned = await comments.boundingBox();
  expect(pinned?.x).toBeCloseTo(initial.x, 0);

  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const offsets = await scroll.evaluate((element) => ({
    left: element.scrollLeft,
    pageTop: window.scrollY,
    regionTop: element.scrollTop,
  }));
  expect(offsets.pageTop).toBeGreaterThan(0);
  expect(offsets.regionTop).toBe(0);
  expect(offsets.left).toBeGreaterThan(0);

  const duration = table.getByRole("cell", { name: "54.0 min", exact: true });
  await expect(duration).toBeInViewport({ ratio: 1 });
  expect(
    await duration.evaluate((cell) => {
      const { x, y, width, height } = cell.getBoundingClientRect();
      return cell.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      );
    }),
  ).toBe(true);
  await scroll.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await expect.poll(shadowCount).toBe(2);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(headers).toHaveText(desktopColumns);
});

for (const width of [390, 1440]) {
  test(`trip records keep the breadcrumb in place at ${width}px wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route("**/api/trips**", async (route) => {
      await pending;
      return route.fulfill(tripPreviewResponse([trip]));
    });
    await page.route("**/api/trip-comment-counts**", (route) =>
      route.fulfill({ json: { [trip.trip_id]: 0 } }),
    );
    await page.goto("/trips");

    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    const breadcrumbX = () =>
      breadcrumb.evaluate((element) => element.getBoundingClientRect().x);
    await expect(
      page.getByRole("status").filter({ hasText: "Loading…" }),
    ).toBeVisible();
    const loadingBreadcrumbX = await breadcrumbX();
    finish();

    await expect(
      page.getByRole("table", { name: "Matching trips" }),
    ).toBeVisible();
    expect(await breadcrumbX()).toBeCloseTo(loadingBreadcrumbX, 0);

    await page.setViewportSize({ width, height: 680 });
    expect(await breadcrumbX()).toBeCloseTo(loadingBreadcrumbX, 0);
  });
}

test("desktop trip records scroll with the page and keep the column headings visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rows = Array.from({ length: 40 }, (_, index) => ({
    ...trip,
    trip_id: `trip-${index}`,
    fare: index,
  }));
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/trips**", async (route) => {
    await pending;
    return route.fulfill(tripPreviewResponse(rows));
  });
  await page.route("**/api/trip-comment-counts**", (route) =>
    route.fulfill({
      json: Object.fromEntries(rows.map(({ trip_id }) => [trip_id, 0])),
    }),
  );
  await page.goto("/trips");

  const loading = page.locator(".trip-records .loading");
  await expect(loading.getByRole("status")).toHaveText("Loading…");
  await expect(loading).toHaveCSS("border-top-left-radius", "0px");
  await expect(loading).toHaveCSS("border-top-width", "0px");
  finish();

  const table = page.getByRole("table", { name: "Matching trips" });
  const region = page.getByRole("region", { name: "Scrollable trip records" });
  const heading = table.getByRole("columnheader", { name: "Fare" });
  await heading.hover();
  await page.mouse.wheel(0, 640);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  expect(await region.evaluate((element) => element.scrollTop)).toBe(0);
  await expect(heading).toBeInViewport({ ratio: 1 });
  const headerBottom = await page
    .locator(".workspace-header")
    .evaluate((element) => element.getBoundingClientRect().bottom);
  expect((await heading.boundingBox())?.y).toBeCloseTo(headerBottom, 0);

  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await expect(
    table.getByRole("cell", { name: "$39.00", exact: true }),
  ).toBeInViewport();
});

test("reselecting the current mobile sort preserves the list and history", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const searches: URLSearchParams[] = [];
  await page.route("**/api/trips**", (route) => {
    searches.push(new URL(route.request().url()).searchParams);
    return route.fulfill(
      tripPreviewResponse(
        Array.from({ length: 30 }, (_, index) => ({
          ...trip,
          trip_id: `trip-${index}`,
        })),
      ),
    );
  });
  await page.goto("/trips?zip=10001&sort=fare");
  await expect(page.getByText("30 trips", { exact: true })).toBeVisible();
  const scrollTop = () => page.evaluate(() => window.scrollY);
  await page.evaluate(() => window.scrollTo(0, 80));
  await expect.poll(scrollTop).toBe(80);
  const historyLength = await page.evaluate(() => history.length);
  const trigger = page.getByRole("button", { name: /^Sort trips/ });
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await trigger.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemradio")).toHaveText([
    "Latest pickup",
    "Highest fare",
    "Longest distance",
  ]);
  await menu
    .getByRole("menuitemradio", { name: "Highest fare", checked: true })
    .click();
  await expect(trigger).toBeFocused();
  await expect(menu).toBeHidden();
  await expect(page.getByText("30 trips", { exact: true })).toBeVisible();
  expect(await scrollTop()).toBe(80);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  expect(searches).toHaveLength(1);
  expect(searches[0]?.get("zip")).toBe("10001");
  expect(searches[0]?.get("sort")).toBe("fare");
});

test("sidebar collapses to icons, keeps filters, persists, and supports the keyboard shortcut", async ({
  page,
}) => {
  await page.goto("/genie?zip=10001");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation).toBeVisible();
  const expanded = await navigation.boundingBox();
  expect(expanded?.width).toBeGreaterThan(200);

  const collapse = navigation.getByRole("button", {
    name: "Collapse sidebar",
    exact: true,
  });
  await collapse.press("Enter");
  await expect(
    navigation.getByRole("button", { name: "Expand sidebar", exact: true }),
  ).toBeFocused();
  await expect
    .poll(async () => (await navigation.boundingBox())?.width)
    .toBeLessThan(65);
  const trips = page.getByRole("link", {
    name: "Trip explorer",
    exact: true,
  });
  const tooltip = page
    .locator(".tooltip-panel")
    .filter({ hasText: "Trip explorer" });
  await trips.hover();
  await expect(tooltip).toBeVisible();
  await trips.focus();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();
  await expect(trips).toBeFocused();
  await trips.click();
  await expect(page).toHaveURL(/\/trips\?zip=10001$/);
  await expect(trips).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expand sidebar", exact: true }),
  ).toBeVisible();

  await page.keyboard.press("ControlOrMeta+b");
  await expect(
    page.getByRole("button", { name: "Collapse sidebar", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await navigation.boundingBox())?.width)
    .toBeGreaterThan(200);
});

test("mobile sidebar traps focus, closes on navigation and Escape, and leaves desktop preference intact", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/genie?zip=10001");
  const trigger = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await trigger.click();
  const drawer = page.getByRole("dialog", { name: "Sidebar", exact: true });
  await expect(drawer.getByRole("navigation")).toBeVisible();
  await expect(
    drawer.getByRole("navigation", { name: "Main navigation" }),
  ).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect
    .poll(() =>
      drawer.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  await drawer.getByRole("link", { name: "Trip map", exact: true }).click();
  await expect(page).toHaveURL(/\/trip-map\?zip=10001$/);
  await expect(drawer).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Trip hotspots", exact: true }),
  ).toBeVisible();
  await trigger.click();
  await expect(drawer.getByRole("navigation")).toBeVisible();
  await expect(drawer).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .last()
    .click();
  await expect(drawer).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(
    page.getByRole("button", { name: "Collapse sidebar", exact: true }),
  ).toBeVisible();
});

test.describe("touch navigation", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("opening the sidebar by touch focuses the drawer until the user tabs to a control", async ({
    browserName,
    page,
  }) => {
    await page.goto("/genie");
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .tap();

    const drawer = page.getByRole("dialog", { name: "Sidebar", exact: true });
    await expect(drawer).toBeFocused();
    await expect(drawer).toHaveCSS("outline-style", "none");

    const brand = drawer.getByRole("link", {
      name: "NYC Taxi overview",
      exact: true,
    });
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(brand).toBeFocused();
    await expect(brand).toHaveCSS("outline-style", "solid");
  });
});

test("saved view dialog has labelled fields, keyboard dismissal, and restores focus", async ({
  page,
}) => {
  await page.goto("/trips?zip=10001");
  const trigger = page.getByRole("button", {
    name: "Save view",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "What would you call this view?",
    exact: true,
  });
  await expect(
    dialog.getByRole("textbox", { name: "View name", exact: true }),
  ).toBeFocused();
  await expect(
    dialog.getByRole("button", { name: "Save view", exact: true }),
  ).toBeDisabled();
  await dialog
    .getByRole("textbox", { name: "View name", exact: true })
    .fill("Test draft");
  await expect(
    dialog.getByRole("button", { name: "Save view", exact: true }),
  ).toBeEnabled();
  await expect(dialog).toContainText("ZIP 10001");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("sidebar reveals the full profile with the keyboard and from the collapsed rail", async ({
  page,
}) => {
  const name = "Avery Morgan with a long display name";
  const email = "avery.morgan.with.a.long.address@example.com";
  await page.setExtraHTTPHeaders({
    "X-Forwarded-Preferred-Username": name,
    "X-Forwarded-Email": email,
    "X-Forwarded-User": "viewer-1",
  });
  await page.goto("/genie");
  const profile = page.getByRole("button", { name: `Signed in as ${name}` });
  const details = page.getByRole("dialog", { name, exact: true });
  await expect(profile.getByText(name, { exact: true })).toBeVisible();
  await expect(profile.getByText(email, { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator("#main-navigation")
        .evaluate((sidebar) => sidebar.scrollWidth - sidebar.clientWidth),
    )
    .toBe(0);
  await expect(
    page.locator("header").getByText("Databricks", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Databricks sample data", { exact: true }),
  ).toHaveCount(0);
  await profile.focus();
  await profile.press("Enter");
  await expect(details.getByText(email, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(profile).toBeFocused();
  await page
    .getByRole("button", { name: "Collapse sidebar", exact: true })
    .click();
  await expect(profile.getByText("AM", { exact: true })).toBeVisible();
  await profile.hover();
  await expect(details.getByText(email, { exact: true })).toBeVisible();
});

test.describe("profile in the mobile drawer", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });

  test("a tap shows the full identity and wraps long text inside the viewport", async ({
    page,
  }) => {
    const name = "Avery Morgan with a long display name";
    const email = `${"a".repeat(60)}@example.com`;
    await page.route("**/api/me", (route) =>
      route.fulfill({ json: { name, email } }),
    );
    await page.goto("/genie");
    await page.getByRole("button", { name: "Open navigation" }).tap();
    const drawer = page.getByRole("dialog", { name: "Sidebar", exact: true });
    const profile = drawer.getByRole("button", {
      name: `Signed in as ${name}`,
    });
    await profile.tap();
    const details = page.getByRole("dialog", { name, exact: true });
    const address = details.getByText(email, { exact: true });
    await expect(address).toBeVisible();
    expect(
      await address.evaluate(
        ({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth,
      ),
    ).toBe(true);
    const bounds = await details.boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(320);
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(profile).toBeVisible();
  });
});

test("sidebar omits the optional profile when no user identity is available", async ({
  page,
}) => {
  await page.route("**/api/me", (route) => route.fulfill({ json: null }));
  const response = page.waitForResponse("**/api/me");
  await page.goto("/genie");
  await response;
  await expect(page.getByLabel(/^Signed in as /)).toHaveCount(0);
  await expect(
    page.getByText("Databricks sample data", { exact: true }),
  ).toHaveCount(0);
});
