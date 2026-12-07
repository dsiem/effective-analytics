import { expect, test } from "@playwright/test";
import { choose } from "./table-select";
import { trip, tripPreviewResponse } from "../trip-fixture";

const rows = [
  trip,
  { ...trip, trip_id: "two", pickup_zip: "00123", fare: 24 },
  { ...trip, trip_id: "three", fare: 24 },
];

test("Explore counts the other enabled filters and keeps the current field available", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let requests = 0;
  await page.route("**/api/trips**", (route) => {
    requests++;
    return route.fulfill(tripPreviewResponse(rows, true));
  });
  await page.goto("/trips");
  const panel = page.getByRole("complementary", { name: "Table tools" });
  const trigger = page.getByRole("button", { name: "Explore", exact: true });
  await trigger.click();
  const apply = panel.getByRole("button", { name: "Apply filter" });
  await panel.getByRole("button", { name: /\$24 · 2 rows/ }).click();
  await expect(panel.getByText("2 of 3 loaded trips match")).toBeVisible();
  await apply.click();
  await expect(panel.getByText("3 loaded rows", { exact: true })).toBeVisible();
  await choose(panel.getByLabel("Explore column"), "Pickup ZIP");
  await expect(
    panel.getByText("2 loaded rows matching all other active filters"),
  ).toBeVisible();
  await panel.getByLabel("Find or enter a value").fill("001");
  await panel.getByRole("button", { name: /00123/ }).click();
  await apply.click();
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await page.getByRole("button", { name: /Pause Fare/ }).click();
  await expect(panel.getByText("3 loaded rows", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: /10001.*2/ })).toBeVisible();
  expect(requests).toBe(1);
  await panel.getByLabel("Find or enter a value").press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Values keeps an unfinished filter across tabs and drops it when rules change @webkit", async ({
  page,
}) => {
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  await page.goto("/trips");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Explore").click();
  const panel = page.getByRole("complementary", { name: "Table tools" });
  const field = panel.getByRole("combobox", { name: "Explore column" });
  await field.press("Enter");
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await choose(field, "Pickup ZIP");
  await panel.getByLabel("Find or enter a value").fill("001");
  await panel.getByRole("button", { name: /00123/ }).click();
  await button("Columns").click();
  await button("Values").click();
  await expect(field).toHaveText("Pickup ZIP");
  await expect(button("Remove 00123")).toBeVisible();
  await button("Apply filter").click();
  await panel.getByLabel("Find or enter a value").fill("100");
  await button("Columns").click();
  await page.getByRole("button", { name: /^Remove Pickup ZIP/ }).click();
  await button("Values").click();
  await expect(field).toHaveText("Pickup ZIP");
  await expect(panel.getByLabel("Find or enter a value")).toHaveValue("");
  await expect(button("Apply filter")).toBeDisabled();
});

test("short results align the tools header and keep column settings within reach @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  await page.goto("/trips");
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Table tools" });
  const table = page.getByRole("table", { name: "Matching trips" });
  const heading = table.getByRole("columnheader").first();
  const values = panel.getByRole("button", { name: "Values" });
  await expect
    .poll(async () => {
      const left = (await heading.boundingBox())!;
      const right = (await values.boundingBox())!;
      return Math.abs(left.y + left.height - right.y - right.height);
    })
    .toBeLessThanOrEqual(2);
  const distribution = panel.getByRole("button", { name: /\$24 · 2 rows/ });
  expect((await distribution.boundingBox())!.y).toBeLessThan(
    (await panel.getByLabel("Condition").boundingBox())!.y,
  );
  await panel.getByRole("button", { name: "Columns", exact: true }).click();
  await panel.getByText("Column widths", { exact: true }).click();
  await panel.getByLabel("Fare width in pixels").fill("120");
  await expect(values).toBeInViewport();
  expect((await panel.boundingBox())!.height).toBeLessThan(450);
});

test.describe("narrow touch results", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 760 } });
  test("tools open above the table and leave its width intact", async ({
    page,
  }) => {
    await page.route("**/api/trips**", (r) =>
      r.fulfill(tripPreviewResponse(rows)),
    );
    await page.goto("/trips");
    const table = page.getByRole("table", { name: "Matching trips" });
    await expect(table).toBeVisible();
    const width = (await table.boundingBox())!.width;
    await page.getByRole("button", { name: "Explore", exact: true }).tap();
    const panel = page.getByRole("complementary", { name: "Table tools" });
    const condition = panel.getByLabel("Condition");
    await expect(condition).toBeVisible();
    expect((await condition.boundingBox())!.height).toBeLessThan(60);
    await panel.getByRole("button", { name: "Columns", exact: true }).tap();
    const box = (await panel.boundingBox())!;
    const grid = (await table.boundingBox())!;
    expect(grid.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
    expect(grid.width).toBe(width);
    expect(
      await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await panel.getByRole("button", { name: "Close table tools" }).tap();
    await expect(panel).toHaveCount(0);
  });
});

test("the dock stays beside the last virtual row after a page jump @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/trips**", (r) =>
    r.fulfill(
      tripPreviewResponse(
        Array.from({ length: 500 }, (_, i) => ({
          ...trip,
          trip_id: String(i),
          fare: i,
        })),
      ),
    ),
  );
  await page.goto("/trips");
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Table tools" });
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(panel).toBeVisible();
  await expect
    .poll(
      async () =>
        (await panel.boundingBox())!.x - (await table.boundingBox())!.x,
    )
    .toBeGreaterThan(500);
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await expect(
    table.getByRole("cell", { name: "$499.00", exact: true }),
  ).toBeInViewport();
  await expect(
    panel.getByRole("button", { name: "Columns", exact: true }),
  ).toBeInViewport();
});

test("quick edits float over stable rows and column filters use the open dock @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/trips**", (route) =>
    route.fulfill(tripPreviewResponse(rows)),
  );
  await page.goto("/trips");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(table).toBeVisible();
  const top = (await table.boundingBox())!.y;
  await button("Filter").click();
  const popup = page.getByRole("dialog", { name: "Filter rows" });
  await expect(popup).toBeVisible();
  expect((await table.boundingBox())!.y).toBeCloseTo(top, 0);
  await popup.getByLabel("Date", { exact: true }).fill("2016-02-01");
  await page.getByRole("heading", { name: "Matching trips" }).click();
  await expect(popup).toHaveCount(0);
  await expect(table.getByRole("row")).toHaveCount(4);
  await button("Explore").click();
  const dock = page.getByRole("complementary", { name: "Table tools" });
  await button("Filter Pickup time").click();
  await expect(dock.getByLabel("Date", { exact: true })).toHaveValue("");
  await expect(popup).toHaveCount(0);
  await button("Sort order").click();
  await page
    .getByRole("form", { name: "Edit sort order" })
    .getByLabel("Default order")
    .press("Escape");
  await expect(button("Sort order")).toBeFocused();
  await expect(dock).toBeVisible();
});
