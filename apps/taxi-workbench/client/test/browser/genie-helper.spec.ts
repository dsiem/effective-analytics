import { fitsViewport } from "./layout";
import { choose } from "./table-select";
import { tripPreviewResponse } from "../trip-fixture";
import { overview as demoOverview, trips } from "../../demo/fixtures";
import {
  decodeRefinement,
  refineTrips,
} from "@effective-analytics/taxi-contracts/trips";
import { expect, type Page, test } from "@playwright/test";
import { gpsFixture } from "../gps-fixture";

const filters = { from: "2016-01-10", to: "2016-01-20", zip: "10001" };
const query = new URLSearchParams(filters).toString();
const operation = { conversationId: "conversation", messageId: "message" };
const messagePath = "**/api/genie/conversation/messages/message";
const overview = {
  summary: {
    trips: 2184,
    revenue: 29308,
    avg_fare: 13.42,
    avg_distance: 2.8,
    avg_duration: 14,
  },
  daily: [
    { day: "2016-01-10", trips: 184, revenue: 2469 },
    { day: "2016-01-11", trips: 280, revenue: 3757 },
  ],
  hourly: [
    { hour: 8, revenue: 1200, trips: 100, avg_fare: 12 },
    { hour: 18, revenue: 3000, trips: 200, avg_fare: 15 },
  ],
  zones: [{ zip: "10001", trips: 2184, revenue: 29308, avg_fare: 13.42 }],
  queriedAt: "2026-11-14T08:00:00Z",
};
const reply = {
  ...operation,
  text: "The evening has the most pickups in the displayed hours.",
  queries: [
    {
      sql: "SELECT pickup_zip, COUNT(*) AS trips FROM samples.nyctaxi.trips GROUP BY pickup_zip",
      description: "Trips by pickup ZIP",
      columns: [
        { name: "pickup_zip", kind: "text" },
        { name: "trips", kind: "number" },
      ],
      rows: [["10001", "2184"]],
      truncated: true,
    },
  ],
};

async function openHelper(page: Page) {
  await page
    .locator("header")
    .getByRole("button", { name: "Ask Genie", exact: true })
    .press("Enter");
  return page.getByRole("dialog", { name: "Genie", exact: true });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-01", to: "2016-02-29", trips: 21932 },
    }),
  );
  await page.route("**/api/hotspots**", (route) =>
    route.fulfill({ json: gpsFixture() }),
  );
  await page.route("**/api/overview**", (route) =>
    route.fulfill({ json: overview }),
  );
  await page.route("**/api/trips**", (route) => {
    const trip = {
      trip_id: "1a2f4670-fcd5-4ac1-9232-2d6b5b91664a",
      pickup_at: "2016-01-11 18:00:00",
      dropoff_at: "2016-01-11 18:14:00",
      pickup_zip: "10001",
      dropoff_zip: "10003",
      distance: 2.8,
      duration: 14,
      fare: 13.42,
    };
    return route.fulfill(tripPreviewResponse([trip], true));
  });
  await page.route("**/api/genie", (route) =>
    route.fulfill({ json: operation }),
  );
  await page.route(messagePath, (route) =>
    route.fulfill({
      json: { ...operation, state: "completed", status: "COMPLETED" },
    }),
  );
  await page.route(`${messagePath}/result`, (route) =>
    route.fulfill({ json: reply }),
  );
});

test("pressing Enter sends edits typed before the next render", async ({
  page,
}) => {
  await page.goto(`/?${query}`);
  const helper = await openHelper(page);
  const textbox = helper.getByRole("textbox");
  await textbox.fill("First");
  await expect(
    helper.getByRole("button", { name: "Send question" }),
  ).toBeEnabled();

  const submitted = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/genie",
  );
  await textbox.evaluate((element) => {
    if (!(element instanceof HTMLTextAreaElement))
      throw new Error("Expected a question textarea");
    element.value = "First last";
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect((await submitted).postDataJSON()).toMatchObject({
    content: "First last",
  });
});

test("Genie focuses the composer and returns focus on Escape @webkit", async ({
  page,
}) => {
  await page.goto(`/?${query}`);
  const helper = await openHelper(page);
  await expect(helper.getByRole("textbox")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(helper).toHaveCount(0);
  await expect(
    page
      .locator("header")
      .getByRole("button", { name: "Ask Genie", exact: true }),
  ).toBeFocused();
});

test("a denied Genie question keeps the chart and its filters available", async ({
  page,
}) => {
  const message = "Even Genie needs permission to send this question.";
  await page.route("**/api/genie", (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: "permission_denied", message } },
    }),
  );
  await page.goto(`/?${query}`);
  await page
    .getByRole("button", { name: "Ask Genie about trips by pickup date" })
    .click();
  const helper = page.getByRole("dialog", { name: "Genie", exact: true });
  await expect(helper.getByText("Your data, in context")).toHaveCount(0);
  await helper.getByRole("textbox").fill("Which day had the most pickups?");
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect(helper.getByRole("alert")).toHaveText(message);
  await expect(
    helper.getByRole("alert").locator('svg[aria-hidden="true"]'),
  ).toBeVisible();
  await helper.getByRole("button", { name: "Close Genie" }).click();
  await expect(
    page.getByRole("group", { name: "Trips by pickup date" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Pickup ZIP code" }),
  ).toHaveValue(filters.zip);
});

test("explains a selected chart in place with its actual data, filters, SQL, and saved scope @webkit", async ({
  page,
}) => {
  const submissions: Record<string, unknown>[] = [];
  await page.route("**/api/genie", (route) => {
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ json: operation });
  });
  await page.goto(`/?${query}`);
  const chart = page.locator(".daily-chart");
  await chart
    .getByRole("button", {
      name: "Ask Genie about trips by pickup date",
      exact: true,
    })
    .press("Enter");
  const helper = page.getByRole("dialog", { name: "Genie", exact: true });
  const scope = helper.getByRole("region", {
    name: "Context for your next question",
  });
  await expect(page).toHaveURL(`/?${query}`);
  await expect(chart).toBeVisible();
  await expect(scope).toContainText("Trips by pickup date");
  await expect(scope).toContainText("Pickup ZIP 10001");
  await expect(helper.getByRole("textbox")).toHaveValue(/Explain the pattern/);
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect(
    helper.getByRole("cell", { name: "2184", exact: true }),
  ).toBeVisible();
  expect(submissions[0]).toMatchObject({
    filters,
    context: { page: "overview", title: "Trips by pickup date" },
  });
  const context = submissions[0]?.context as { data: string };
  expect(JSON.parse(context.data)).toMatchObject({
    metric: "trips",
    daily: overview.daily,
  });
  await helper.getByRole("button", { name: "Expand Genie" }).click();
  await helper.locator('summary[aria-label="Result details"]').click();
  await expect(helper.locator("pre")).toContainText("SELECT pickup_zip");
  await expect(
    helper.getByText(/Genie returned only part of the result/),
  ).toBeVisible();
  await helper.getByRole("button", { name: "Minimize Genie" }).click();
  await helper.getByRole("button", { name: "Close Genie" }).click();
  await expect(
    chart.getByRole("button", {
      name: "Ask Genie about trips by pickup date",
      exact: true,
    }),
  ).toBeFocused();
  await openHelper(page);
  await expect(scope).toContainText("Trips by pickup date");
  await helper.getByRole("button", { name: "Close Genie" }).click();
  await expect(helper).toHaveCount(0);
  await expect(
    page
      .locator("header")
      .getByRole("button", { name: "Ask Genie", exact: true }),
  ).toBeFocused();
  const pickupZip = page.getByRole("textbox", {
    name: "Pickup ZIP code",
    exact: true,
  });
  await pickupZip.fill("10002");
  await expect(pickupZip).toHaveValue("10002");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const updatedFilters = { ...filters, zip: "10002" };
  await expect(page).toHaveURL(`/?${new URLSearchParams(updatedFilters)}`);
  await openHelper(page);
  await expect(scope).toContainText("Trip overview");
  await expect(scope).toContainText("Pickup ZIP 10002");
  await helper
    .getByLabel("Trips by pickup date · View context", { exact: true })
    .click();
  await expect(
    helper
      .getByText("Pickup ZIP 10001", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await helper.getByRole("textbox").fill("Compare fares");
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect.poll(() => submissions.length).toBe(2);
  expect(submissions[1]).toMatchObject({
    filters: updatedFilters,
    conversationId: "conversation",
    context: { title: "Trip overview" },
  });
});

test("a missing ZIP opens the right records without sending the table rule to Genie", async ({
  page,
}) => {
  const dates = { from: "2016-01-04", to: "2016-01-04" };
  const rows = [
    { ...trips[0]!, pickup_zip: "Unknown" },
    { ...trips[1]!, pickup_zip: "00123" },
  ];
  await page.route("**/api/overview**", (route) =>
    route.fulfill({ json: demoOverview(rows) }),
  );
  await page.route("**/api/trips**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.has("zip")).toBe(false);
    const rules = decodeRefinement(params.get("refine")!);
    return route.fulfill(tripPreviewResponse(refineTrips(rows, rules)));
  });
  const search = new URLSearchParams(dates);
  await page.goto(`/?${search}`);
  await expect(
    page.getByRole("link", { name: "View trips in 00123" }),
  ).toHaveAttribute("href", `/trips?${search}&zip=00123`);
  await page
    .getByRole("link", { name: "View trips without a pickup ZIP" })
    .click();
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table).toContainText("Unknown → 10019");
  await expect(
    page.getByText(/Rules apply before the 10,000-trip limit/),
  ).toBeVisible();
  const helper = await openHelper(page);
  await expect(
    helper.getByText("Genie uses only the pickup dates and ZIP."),
  ).toBeVisible();
  const question = "How many trips were there in total?";
  const submitted = page.waitForRequest("**/api/genie");
  await helper.getByRole("button", { name: question }).click();
  expect((await submitted).postDataJSON()).toEqual({
    content: question,
    filters: dates,
  });
});

test("a Records follow-up sends the applied filters after viewing a chart", async ({
  page,
}) => {
  let complete = false;
  const submissions: Record<string, unknown>[] = [];
  await page.route("**/api/genie", (route) => {
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ json: operation });
  });
  await page.route(messagePath, (route) =>
    route.fulfill({
      json: {
        ...operation,
        state: complete ? "completed" : "pending",
        status: complete ? "COMPLETED" : "EXECUTING_QUERY",
      },
    }),
  );
  await page.goto(`/?${query}`);
  const helper = await openHelper(page);
  await helper.getByRole("textbox").fill("Explain this view");
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect(
    helper.getByRole("status").filter({ hasText: "Processing query" }),
  ).toBeVisible();
  await expect(
    helper.getByRole("button", { name: "Send question", exact: true }),
  ).toBeDisabled();
  await expect(
    helper.getByRole("button", { name: "Stop Agent response", exact: true }),
  ).toHaveCount(0);
  await helper.getByRole("button", { name: "Close Genie" }).click();
  await page.getByRole("link", { name: "Records", exact: true }).click();
  await expect(page).toHaveURL(/\/trips\?/);
  await page.goBack();
  await expect(page).toHaveURL(`/?${query}`);
  const previousEntry = await page.evaluate(() =>
    JSON.stringify(history.state),
  );
  expect(previousEntry).not.toContain("Explain this view");
  await page.goForward();
  await expect(page).toHaveURL(/\/trips\?/);
  complete = true;
  await expect
    .poll(() =>
      page.evaluate(() =>
        sessionStorage.getItem("databricks-effect-app.genie.v2"),
      ),
    )
    .toContain('"state":"complete"');
  expect(submissions).toHaveLength(1);
  await page.getByRole("button", { name: "Sort order" }).click();
  await choose(page.getByLabel("Default order"), "Highest fare");
  await page.getByRole("button", { name: "Apply sort" }).click();
  await expect(page).toHaveURL(/sort=fare$/);
  await expect(
    page.getByText("1 shown · more match", { exact: true }),
  ).toBeVisible();
  await openHelper(page);
  const context = helper.getByRole("region", {
    name: "Context for your next question",
  });
  await expect(context).toContainText("Trip records");
  await expect(context).toContainText(
    "Genie uses only the pickup dates and ZIP.",
  );
  await expect(
    helper.getByRole("cell", { name: "2184", exact: true }),
  ).toBeVisible();
  await helper.getByRole("textbox").fill("How many trips match these filters?");
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect.poll(() => submissions.length).toBe(2);
  expect(submissions[1]).toEqual({
    content: "How many trips match these filters?",
    filters,
    conversationId: "conversation",
  });
  await helper.getByRole("button", { name: "Close Genie" }).click();
  await page.reload();
  await openHelper(page);
  await helper
    .getByLabel("Trip records · View context", { exact: true })
    .click();
  await expect(
    helper
      .getByText("Pickup ZIP 10001", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
});

test("the page helper and map action send the same filtered geographic coverage", async ({
  page,
}) => {
  let submitted:
    | { context: { page: string; data: string }; filters: unknown }
    | undefined;
  await page.route("https://tile.openstreetmap.org/**", (route) =>
    route.abort(),
  );
  await page.route("**/api/genie", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: operation });
  });
  await page.goto(`/?${query}`);
  const helper = await openHelper(page);
  await page.getByRole("link", { name: "Hotspots", exact: true }).click();
  await expect(page).toHaveURL(`/hotspots?${query}`);
  await expect(helper.getByRole("region")).toContainText("Pickup hotspots");
  await expect(helper.getByRole("region")).toContainText(
    "Displayed data and applied filters included",
  );
  await helper.getByRole("textbox").fill("Compare these pickup areas");
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  await expect.poll(() => submitted?.context.page).toBe("map");
  expect(submitted?.filters).toEqual(filters);
  const pageData = JSON.parse(submitted?.context.data ?? "{}");
  expect(pageData).toMatchObject({
    query: { endpoint: "pickup", filters },
    endpoint: "pickup",
    locatedTrips: 80,
    shownTrips: 80,
    resolution: 10,
  });
  await expect(
    helper.getByRole("cell", { name: "2184", exact: true }),
  ).toBeVisible();
  await helper.getByRole("button", { name: "Close Genie" }).click();
  await page
    .getByRole("button", { name: "Ask Genie about trip hotspots" })
    .click();
  const mapRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/genie",
  );
  await helper
    .getByRole("button", { name: "Send question", exact: true })
    .click();
  const chart = (await mapRequest).postDataJSON();
  expect(chart.filters).toEqual(filters);
  expect(JSON.parse(chart.context.data)).toEqual(pageData);
});

test("docking keeps the frame, navigation and filter height stable @webkit", async ({
  page,
}) => {
  await page.goto(`/trips?${query}`);
  await expect(
    page.getByRole("table", { name: "Matching trips" }),
  ).toBeVisible();
  const frame = page.locator(".wb-workspace-main");
  const header = page.locator(".wb-workspace-header");
  const geometry = () =>
    frame.evaluate((element) => {
      const { x, y, width } = element.getBoundingClientRect();
      const { borderRadius, borderWidth, boxShadow } =
        getComputedStyle(element);
      const navigation = document
        .querySelector(".wb-sidebar-brand")!
        .getBoundingClientRect();
      const filters = document
        .querySelector(".wb-filter-bar")!
        .getBoundingClientRect();
      return {
        x,
        y,
        width,
        borderRadius,
        borderWidth,
        boxShadow,
        navigation: [navigation.x, navigation.y],
        filters: [filters.x, filters.y, filters.height],
      };
    });
  for (const [width, collapsed] of [
    [1120, false],
    [1280, false],
    [1440, false],
    [1120, true],
  ] as const) {
    await page.setViewportSize({ width, height: 520 });
    if (collapsed)
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
    const before = await geometry();
    const helper = await openHelper(page);
    await expect(helper).toBeVisible();
    await expect.poll(geometry).toEqual(before);
    await fitsViewport(page);
    await page.evaluate(() => window.scrollTo(0, 100));
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);
    const left = (await header.boundingBox())!;
    const right = (await helper.locator(".genie-header").boundingBox())!;
    expect(right.y).toBe(left.y);
    expect(right.height).toBe(left.height);
    await page.evaluate(() => window.scrollTo(0, 0));
    await helper.getByRole("button", { name: "Close Genie" }).click();
    await expect(helper).toBeHidden();
    await expect.poll(geometry).toEqual(before);
  }
});

test("Genie docks beside Trips and can expand without losing its draft @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/trips?${query}`);
  const workspace = page.getByRole("main");
  const explore = page.getByRole("button", { name: "Explore", exact: true });
  await explore.click();
  const table = page.getByRole("table", { name: "Matching trips" });
  const tools = page.getByRole("complementary", { name: "Table tools" });
  const header = table.getByRole("columnheader").first();
  const undocked = (await workspace.boundingBox())!.width;
  await expect
    .poll(async () => (await tools.boundingBox())!.x)
    .toBeGreaterThan((await header.boundingBox())!.x);
  const helper = await openHelper(page);
  const composer = helper.getByRole("textbox");
  const scope = helper.getByRole("region", {
    name: "Context for your next question",
  });
  const summary = scope.locator("summary");
  await expect(summary).toContainText("Trip records");
  await expect(summary).toContainText("ZIP 10001");
  const guidance = scope.getByText(/Genie can make mistakes/);
  await expect(guidance).toBeHidden();
  await summary.click();
  await expect(guidance).toBeVisible();
  await summary.click();
  await composer.fill("Compare these fares");
  const zip = page.getByRole("textbox", { name: "Pickup ZIP code" });
  await zip.press("Escape");
  await expect(helper).toBeVisible();
  await expect(zip).toBeFocused();
  const room = async () => {
    const main = (await workspace.boundingBox())!;
    const genie = (await helper.boundingBox())!;
    return genie.x - main.x - main.width;
  };
  await expect.poll(room).toBe(0);
  await expect
    .poll(async () => {
      const mainHeader = (await page
        .locator(".wb-workspace-header")
        .boundingBox())!;
      const genieHeader = (await helper
        .locator(".genie-header")
        .boundingBox())!;
      return (
        genieHeader.y + genieHeader.height - mainHeader.y - mainHeader.height
      );
    })
    .toBe(0);
  await expect(helper).toHaveCSS("border-radius", "0px");
  await expect(helper).toHaveCSS("box-shadow", "none");
  await expect
    .poll(async () => (await tools.boundingBox())!.y)
    .toBeLessThan((await header.boundingBox())!.y);
  await expect(table).toBeVisible();
  await fitsViewport(page);
  await helper.getByRole("button", { name: "Expand Genie" }).click();
  await expect
    .poll(async () => (await workspace.boundingBox())!.width)
    .toBe(undocked);
  await expect(composer).toHaveValue("Compare these fares");
  await helper.getByRole("button", { name: "Minimize Genie" }).click();
  await expect.poll(room).toBeGreaterThanOrEqual(0);
  await composer.press("Escape");
  await expect(helper).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Ask Genie", exact: true }),
  ).toBeFocused();
  await expect
    .poll(async () => (await workspace.boundingBox())!.width)
    .toBe(undocked);
});

for (const width of [360, 768, 1024]) {
  test(`helper fits ${width}px, preserves drafts, and dismisses with Escape`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/?${query}`);
    const helper = await openHelper(page);
    await expect(helper.getByRole("textbox")).toBeInViewport();
    const expand = helper.getByRole("button", {
      name: "Expand Genie",
      exact: true,
    });
    if (width < 768) await expect(expand).toBeHidden();
    else await expect(expand).toBeVisible();
    const textbox = helper.getByRole("textbox");
    await expect(textbox).toBeFocused();
    await textbox.fill("Compare these fares");
    await page.keyboard.press("Escape");
    await expect(helper).toHaveCount(0);
    await expect(
      page
        .locator("header")
        .getByRole("button", { name: "Ask Genie", exact: true }),
    ).toBeFocused();
    await openHelper(page);
    await expect(textbox).toHaveValue("Compare these fares");
    await helper
      .getByRole("button", { name: "Send question", exact: true })
      .click();
    await expect(
      helper.getByRole("cell", { name: "2184", exact: true }),
    ).toBeVisible();
    await fitsViewport(page);
  });
}
