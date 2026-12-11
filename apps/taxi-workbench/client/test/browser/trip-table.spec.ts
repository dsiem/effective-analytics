import { expectSinglePopupFrame } from "./layout";
import { choose } from "./table-select";
import { expect, test } from "@playwright/test";
import { trip, tripPreviewResponse } from "../trip-fixture";

const rows = [
  trip,
  { ...trip, trip_id: "second", pickup_zip: "00123", distance: 8, fare: 24 },
  {
    ...trip,
    trip_id: "third",
    pickup_at: "2016-01-02 10:00:00",
    distance: 5,
    fare: 24,
  },
];
test("preview rules compose, show their scope, and rerun only on request", async ({
  page,
}) => {
  const searches: URLSearchParams[] = [];
  await page.route("**/api/trips**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    searches.push(query);
    return route.fulfill(
      tripPreviewResponse(
        query.has("refine") ? [{ ...trip, fare: 100 }] : rows,
        true,
      ),
    );
  });
  await page.goto("/trips");
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const editor = page.getByRole("form", { name: "Edit filter" });
  const table = page.getByRole("table", { name: "Matching trips" });
  await button("Filter Fare").click();
  await editor.getByRole("button", { name: /\$24 · 2 rows/ }).click();
  await expect(editor.getByText("2 of 3 loaded trips match")).toBeVisible();
  await choose(editor.getByLabel("Condition"), "between");
  await editor.getByLabel("From").fill("30");
  await editor.getByLabel("Through").fill("24");
  await expect(button("Apply filter")).toBeDisabled();
  await editor.getByLabel("From").fill("20");
  await button("Apply filter").click();
  await expect(table.getByRole("row")).toHaveCount(3);
  await button("Filter").click();
  await choose(editor.getByLabel("Filter column"), "Pickup ZIP");
  await editor.getByLabel("Find or enter a value").fill("001");
  await editor.getByRole("button", { name: /00123/ }).click();
  await button("Apply filter").click();
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByText(/00123 →/)).toBeVisible();
  await button(/Remove Pickup ZIP/).click();
  await button("Sort order").click();
  await button("Add sort").click();
  await choose(page.getByLabel("Sort column 1"), "Fare");
  await button("Add sort").click();
  await choose(page.getByLabel("Sort column 2"), "Distance");
  await choose(page.getByLabel("Direction 2"), "Lowest first");
  await button("Apply sort").click();
  await expect(table.getByRole("row").nth(1)).toContainText("5.00 mi");
  await expect(
    table.getByRole("columnheader", { name: /Sort by Fare/ }),
  ).toHaveAttribute("aria-sort", "descending");
  await button(/^Fare between/).click();
  await editor.getByLabel("From").fill("90");
  await editor.getByLabel("Through").fill("110");
  await button("Apply filter").click();
  await expect(
    page.getByText(/No trips match these rules in the loaded preview/),
  ).toBeVisible();
  expect(searches).toHaveLength(1);
  const rules = new URL(page.url()).searchParams.get("preview");
  await button("Filter and sort all trips").click();
  await expect(table.getByText("$100.00")).toBeVisible();
  expect(searches[1]?.get("refine")).toEqual(rules);
  await button("Use loaded trips").click();
  await expect(
    page.getByText(/No trips match these rules in the loaded preview/),
  ).toBeVisible();
  await button("Sort order").click();
  await button("Clear custom sort").click();
  await button("Cancel").click();
  await expect(button("Filter and sort all trips")).toBeVisible();
  await button("Sort order").click();
  await button("Clear custom sort").click();
  await button("Apply sort").click();
  await expect(button("Apply filters to all trips")).toBeVisible();
  await expect(button(/^Fare between/)).toBeVisible();
  await button("Reset").click();
  await expect(table.getByRole("row")).toHaveCount(4);
});
for (const length of [8000, 8001]) {
  test(`Fare header sort at ${length} preview characters`, async ({ page }) => {
    await page.route("**/api/trips**", (route) =>
      route.fulfill(tripPreviewResponse(rows)),
    );
    const filters = Array.from({ length: 5 }, (_, i) => ({
      field: "pickup_zip",
      op: "notIn",
      values: Array.from({ length: 44 }, (_, j) =>
        String(i * 44 + j).padStart(32, "0"),
      ),
    }));
    const sorted = {
      match: "all",
      filters,
      sorts: [{ field: "fare", direction: "desc" }],
    };
    // Shorten one value to hit the exact serialized limit or one past it.
    const values = filters[0]!.values;
    values[0] = values[0]!.slice(JSON.stringify(sorted).length - length);
    expect(JSON.stringify(sorted)).toHaveLength(length);
    const preview = JSON.stringify({ ...sorted, sorts: [] });
    await page.goto("/trips?" + new URLSearchParams({ preview }));
    const table = page.getByRole("table", { name: "Matching trips" });
    const first = table.getByRole("row").nth(1);
    await expect(first).toContainText("$12.00");
    const before = page.url();
    const sort = table.getByRole("button", { name: "Sort by Fare" });
    await sort.click();
    if (length === 8000) {
      await expect(first).toContainText("$24.00");
      expect(new URL(page.url()).searchParams.get("preview")).toEqual(
        JSON.stringify(sorted),
      );
    } else {
      const editor = page.getByRole("form", { name: "Edit sort order" });
      const feedback = editor.getByRole("status");
      await expect(feedback).toBeVisible();
      await expect(feedback).toContainText("8,000");
      await expect(
        editor.getByRole("button", { name: "Apply sort" }),
      ).toBeDisabled();
      expect(page.url()).toBe(before);
      await expect(first).toContainText("$12.00");
      const remove = page.getByRole("button", { name: /^Remove Pickup ZIP/ });
      await expect(remove).toHaveCount(5);
      await editor.getByRole("button", { name: "Cancel" }).click();
      await remove.first().click();
      await sort.click();
      await expect(first).toContainText("$24.00");
    }
  });
}

test("phone users can combine dates and values with OR, cancel, and navigate back @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  await page.goto("/trips");
  const filter = page.getByRole("button", { name: "Filter", exact: true });
  const editor = page.getByRole("form", { name: "Edit filter" });
  const apply = editor.getByRole("button", { name: "Apply filter" });
  await filter.click();
  await editor.getByLabel("Date", { exact: true }).fill("2016-01-02");
  await apply.click();
  await expect(page.getByText("1 of 3 loaded")).toBeVisible();
  await filter.click();
  await choose(editor.getByLabel("Match filters"), "Match any");
  await choose(editor.getByLabel("Filter column"), "Pickup ZIP");
  await editor.getByRole("button", { name: /00123/ }).click();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await apply.click();
  await expect(page.getByText("2 of 3 loaded")).toBeVisible();
  await filter.click();
  await editor.getByLabel("Filter column").press("Escape");
  await expect(editor).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText("1 of 3 loaded")).toBeVisible();
});

test("table dates use the workspace calendar and keep nested edits open @webkit", async ({
  page,
}) => {
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  await page.goto("/trips");
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  await button("Filter Pickup time").click();
  const date = page.getByLabel("Date", { exact: true });
  await expect(date).toHaveAttribute("placeholder", "YYYY-MM-DD");
  const calendar = button("Choose Pickup time date");
  await calendar.click();
  await expect(page.getByLabel("Calendar month")).toHaveValue("2016-01");
  await expect(button(/January 3, 2016/)).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(calendar).toBeFocused();
  await calendar.click();
  await button(/January 2, 2016/).click();
  await expect(date).toHaveValue("2016-01-02");
  await date.fill("2016-02-31");
  await expect(button("Apply filter")).toBeDisabled();
  const condition = page.getByRole("combobox", { name: "Condition" });
  await condition.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await expectSinglePopupFrame(page.getByRole("listbox"));
  await page.keyboard.press("Escape");
  await expect(condition).toBeFocused();
  await choose(condition, "between");
  await expect(condition).toHaveText("between");
  const range = button(/^Date range/);
  await range.click();
  await expect(page.getByLabel("Calendar month")).toHaveValue("2016-01");
  await button(/January 2, 2016/).click();
  await button(/January 3, 2016/).click();
  await expect(range).toBeFocused();
  await expect(range).toContainText(/Jan 2\s*–\s*3, 2016/);
  await button("Apply filter").click();
  await expect(
    page.getByRole("table", { name: "Matching trips" }).getByRole("row"),
  ).toHaveCount(2);
  await button("Explore").click();
  const panel = page.getByRole("complementary", { name: "Table tools" });
  await choose(panel.getByLabel("Explore column"), "Pickup time");
  await range.click();
  await expect(button(/January 4, 2016/)).toBeEnabled();
  await button("Clear date range").click();
  await expect(range).toContainText("Choose dates");
  await expect(button("Apply filter")).toBeDisabled();
  await range.click();
  await button("Type dates").click();
  await page.getByLabel("Start date", { exact: true }).fill("2016-01-05");
  await page.getByLabel("End date", { exact: true }).fill("2016-01-04");
  await button("Done").click();
  await expect(button("Apply filter")).toBeDisabled();
  await range.click();
  await button("Type dates").click();
  await page.getByLabel("End date", { exact: true }).fill("2016-02-01");
  await button("Done").click();
  await expect(button("Apply filter")).toBeEnabled();
  await range.click();
  await page.keyboard.press("Escape");
  await expect(range).toBeFocused();
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/2016-01-02/);
});

test("Back and Forward discard unfinished filters when switching query scope @webkit", async ({
  page,
}) => {
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  const rules = JSON.stringify({
    match: "all",
    filters: [{ field: "distance", op: "gte", values: ["1"] }],
    sorts: [],
  });
  await page.goto("/trips?preview=" + encodeURIComponent(rules));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Apply filters to all trips").click();
  await expect(button("Use loaded trips")).toBeVisible();
  await button("Explore").click();
  const value = page
    .getByRole("form", { name: "Edit filter" })
    .getByLabel(/Value/);
  await value.fill("3");
  await page.goBack();
  await expect(button("Apply filters to all trips")).toBeVisible();
  await expect(value).toHaveValue("");
  await value.fill("4");
  await page.goForward();
  await expect(button("Use loaded trips")).toBeVisible();
  await expect(value).toHaveValue("");
  await expect(
    page.getByRole("table", { name: "Matching trips" }),
  ).toBeVisible();
});

test("Back closes an unfinished popover when the previous query has the same rule count", async ({
  page,
}) => {
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  const rules = JSON.stringify({
    match: "all",
    filters: [{ field: "fare", op: "gte", values: ["1"] }],
    sorts: [],
  });
  await page.goto("/trips?refine=" + encodeURIComponent(rules));
  const chip = page.getByRole("button", { name: /^Fare at least/ });
  const editor = page.getByRole("form", { name: "Edit filter" });
  await chip.click();
  await editor.getByLabel(/Value/).fill("2");
  await editor.getByRole("button", { name: "Apply filter" }).click();
  await expect(chip).toContainText("$2");
  await chip.click();
  await editor.getByLabel(/Value/).fill("3");
  await page.goBack();
  await expect(editor).toHaveCount(0);
  await expect(chip).toContainText("$1");
  await chip.click();
  await expect(editor.getByLabel(/Value/)).toHaveValue("1");
});
