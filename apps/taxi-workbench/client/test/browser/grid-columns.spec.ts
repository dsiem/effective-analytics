import { expect, test, type Page } from "@playwright/test";
import { trip, tripPreviewResponse } from "../trip-fixture";

async function open(page: Page) {
  await page.route("**/api/trips**", (r) =>
    r.fulfill(
      tripPreviewResponse(
        Array.from({ length: 80 }, (_, i) => ({ ...trip, trip_id: String(i) })),
      ),
    ),
  );
  await page.goto("/trips");
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(table).toBeVisible();
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await page.getByRole("button", { name: "Columns", exact: true }).click();
  return table;
}

test("reorder, hide and restore columns without changing row actions", async ({
  page,
}) => {
  const table = await open(page);
  const headers = table.getByRole("columnheader");
  await page.getByRole("button", { name: "Move Fare up" }).click();
  await expect(headers.nth(4)).toContainText("Fare");
  await expect(
    table.getByRole("row").nth(1).getByRole("cell").nth(4),
  ).toHaveText("$12.00");
  for (const name of [
    "Distance",
    "Duration",
    "Pickup time",
    "Route · ZIP codes",
    "Drop-off time",
  ])
    await page.getByLabel("Show " + name, { exact: true }).uncheck();
  await expect(page.getByLabel("Show Fare")).toBeDisabled();
  await expect(headers).toHaveCount(2);
  await expect(headers.last()).toHaveText("Comments");
  await page.getByRole("button", { name: "Reset columns" }).click();
  await expect(headers).toHaveCount(7);
  await expect(headers.nth(5)).toContainText("Fare");
});

test("pinned columns track resized widths while the action column stays accessible @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 840 });
  const table = await open(page);
  await page.getByRole("button", { name: "Pin Fare", exact: true }).click();
  await page.getByText("Column widths", { exact: true }).click();
  const width = page.getByRole("spinbutton", { name: "Fare width in pixels" });
  await width.pressSequentially("135");
  await width.press("Tab");
  const other = page.getByRole("spinbutton", {
    name: "Distance width in pixels",
  });
  await other.fill("720");
  await other.press("Tab");
  const fare = table.getByRole("columnheader").first();
  await expect(fare).toContainText("Fare");
  await expect
    .poll(async () => Math.round((await fare.boundingBox())?.width ?? 0))
    .toBe(135);
  const scroll = page.getByRole("region", { name: "Scrollable trip records" });
  const left = async () => (await fare.boundingBox())?.x;
  const before = await left();
  await scroll.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  await expect.poll(left).toBeCloseTo(before!, 0);
  await expect(table.getByRole("columnheader").last()).toBeInViewport();
  await page.setViewportSize({ width: 320, height: 800 });
  await fare.scrollIntoViewIfNeeded();
  await scroll.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect.poll(async () => (await fare.boundingBox())?.x).toBeLessThan(0);
  await expect(table.getByRole("columnheader").last()).toBeInViewport();
});

test("dragging a column edge sets its width and double-click restores auto sizing @webkit", async ({
  page,
}) => {
  const table = await open(page);
  await page.getByRole("button", { name: "Pin Fare", exact: true }).click();
  const first = table.getByRole("columnheader").first();
  await expect(first).toContainText("Fare");
  const grip = first.locator(".wb-column-grip");
  await grip.scrollIntoViewIfNeeded();
  const edge = await grip.boundingBox();
  const original = await first.boundingBox();
  if (!edge || !original) throw Error("Missing header");
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    edge.x + edge.width / 2 + 48,
    edge.y + edge.height / 2,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect
    .poll(async () => Math.round((await first.boundingBox())?.width ?? 0))
    .toBe(Math.round(original.width + 48));
  await grip.dblclick();
  await expect(first).toContainText("Fare");
  await expect
    .poll(async () => Math.round((await first.boundingBox())?.width ?? 0))
    .toBe(Math.round(original.width));
});
