import { expectUncovered } from "./layout";
import { expect, test, type Page } from "@playwright/test";
import { trip, tripPreviewResponse } from "../trip-fixture";

async function trips(page: Page, count = 3) {
  const rows = Array.from({ length: count }, (_, i) => ({
    ...trip,
    trip_id: "ride-" + i,
    distance: i + 2,
    fare: i + 12,
  }));
  await page.route("**/api/trips**", (r) =>
    r.fulfill(tripPreviewResponse(rows)),
  );
  await page.route("**/api/trip-comment-counts**", (r) =>
    r.fulfill({ json: {} }),
  );
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          document.documentElement.dataset.copied = value;
        },
      },
    });
  });
  await page.goto("/trips");
  const table = page.getByRole("table", { name: "Matching trips" });
  await expect(table).toBeVisible();
  return {
    cell: (row: number, col: number) =>
      table.locator(
        'td[data-cell-row="' + row + '"][data-cell-col="' + col + '"]',
      ),
    strip: page.getByRole("group", { name: "Cell selection" }),
    menu: page.getByRole("menu", { name: "Cell actions" }),
  };
}

test("drag selects a rectangle, shows separate measures and copies raw values @webkit", async ({
  page,
}) => {
  const { cell, strip, menu } = await trips(page);
  await cell(0, 3).hover();
  await page.mouse.down();
  await cell(1, 5).hover();
  await page.mouse.up();
  await expect(strip).toContainText("6 cells");
  await expect(strip).toContainText("2 rows × 3 columns");
  await expect(strip).toContainText("Average $12.50");
  const stats = strip.getByRole("button", { name: "Selection statistics" });
  await stats.click();
  const details = strip.getByRole("table", { name: "Selection statistics" });
  await expect(details.getByRole("row").nth(1)).toContainText("5 mi");
  await expect(details.getByRole("row").nth(2)).toContainText("15 min");
  await expect(details.getByRole("row").nth(3)).toContainText("$12.50");
  await page.keyboard.press("Escape");
  await expect(stats).toBeFocused();
  await cell(1, 5).focus();
  await page.evaluate(() => {
    window.addEventListener(
      "copy",
      (event) => {
        document.documentElement.dataset.keyboardCopy =
          event.clipboardData?.getData("text/plain");
      },
      { once: true },
    );
  });
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.locator("html")).toHaveAttribute(
    "data-keyboard-copy",
    "2\t15\t12\n3\t15\t13",
  );
  await cell(0, 5).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Copy value" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-copied", "12");
  await strip.getByRole("button", { name: "Copy 6 cells" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-copied",
    "2\t15\t12\n3\t15\t13",
  );
  await cell(0, 5).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /Exclude Fare/ }).click();
  await expect(strip).toHaveCount(0);
  await expect(cell(0, 5)).toHaveText("$13.00");
});

test("Genie ignores nulls in selection averages and can isolate empty cells", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const query = {
      description: "Fares",
      columns: [
        { name: "ZIP", kind: "text" },
        { name: "Fare", kind: "number" },
      ],
      rows: [
        ["00123", "2.1"],
        ["10001", null],
        ["10001", "3.2"],
      ],
      truncated: true,
      sql: "SELECT zip, fare FROM trips",
    };
    sessionStorage.setItem(
      "databricks-effect-app.genie.v2",
      JSON.stringify([
        {
          id: "sample",
          question: "Compare fares",
          state: "complete",
          reply: {
            conversationId: "conversation",
            messageId: "message",
            text: "Returned sample",
            queries: [query],
          },
        },
      ]),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Genie", exact: true });
  const table = dialog.getByRole("table", { name: "Fares" });
  await table.getByText("00123").click();
  await table.getByText("3.2", { exact: true }).click({ modifiers: ["Shift"] });
  const strip = dialog.getByRole("group", { name: "Cell selection" });
  await expect(strip).toContainText("6 cells");
  await expect(strip).toContainText("2 of 3 values");
  await expect(strip).toContainText("Average 2.65");
  await expect(strip).not.toContainText("ZIP");
  const empty = table.getByRole("cell", { name: "—" });
  await empty.click({ button: "right" });
  await expect(
    dialog.getByRole("menuitem", { name: "Copy 6 cells" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(strip).toContainText("6 cells");
  await empty.click({ button: "right" });
  await dialog.getByRole("menuitem", { name: "Include Fare · Empty" }).click();
  await expect(table.getByRole("cell")).toHaveText(["10001", "—"]);
  await expect(strip).toHaveCount(0);
});

test("keyboard ranges span unmounted records and menu dismissal restores focus @webkit", async ({
  page,
}) => {
  const { cell, strip, menu } = await trips(page, 500);
  const entry = page.getByRole("button", { name: "Select table cells" });
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(cell(0, 0)).toBeFocused();
  await page.keyboard.press("Control+Shift+End");
  await expect(cell(499, 5)).toBeFocused();
  await expectUncovered(cell(499, 5));
  await expect(strip).toContainText("3,000 cells");
  await expect(strip).toContainText("Sum $130,750.00");
  await page.keyboard.press("Shift+F10");
  await expect(
    menu.getByRole("menuitem", { name: "Copy 3,000 cells" }),
  ).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    menu.getByRole("menuitem", { name: "Manage columns" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cell(499, 5)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(strip).toHaveCount(0);
});

test("select all reveals the last cell and keeps statistics accessible on narrow screens @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { cell, strip } = await trips(page, 500);
  await expect(
    page.getByText("Scroll horizontally to see all columns."),
  ).toBeVisible();
  const entry = page.getByRole("button", { name: "Select table cells" });
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(cell(0, 0)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  const fare = strip.getByRole("rowheader", { name: "Fare" });
  await expect(fare).toBeHidden();
  await expect(cell(499, 5)).toBeFocused();
  await expectUncovered(cell(499, 5));
  await strip.getByRole("button", { name: "Selection statistics" }).click();
  await expect(fare).toBeVisible();
});

test("the inspector shows the source value and keeps the footer in place when dismissing actions @webkit", async ({
  page,
}) => {
  const { cell, strip, menu } = await trips(page, 500);
  await cell(0, 5).click();
  const value = strip.getByRole("button", { name: "Show full Fare value" });
  await expect(value).toContainText("$12.00");
  await value.click();
  await expect(
    strip.getByRole("dialog", { name: "Fare · source value" }),
  ).toContainText("12");
  await page.keyboard.press("Escape");
  await expect(value).toBeFocused();
  await page.evaluate(() => window.scrollBy(0, 1800));
  await expect(cell(0, 5)).not.toBeInViewport();
  const trigger = strip.getByRole("button", { name: "Cell actions" });
  const y = await page.evaluate(() => window.scrollY);
  await trigger.click();
  const popup = await menu.boundingBox();
  const anchor = await trigger.boundingBox();
  expect(popup!.y + popup!.height).toBeLessThanOrEqual(anchor!.y);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });
  test("tap to extend a range and open actions for a route", async ({
    page,
  }) => {
    const { cell, strip, menu } = await trips(page);
    await cell(0, 0).tap();
    await strip.getByRole("button", { name: "Select range" }).tap();
    await cell(1, 0).tap();
    await expect(strip).toContainText("2 cells");
    await cell(1, 1).scrollIntoViewIfNeeded();
    await cell(1, 1).tap();
    await strip.getByRole("button", { name: "Cell actions" }).tap();
    await expect(
      menu.getByRole("menuitem", { name: /Include Pickup ZIP/ }),
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: /Exclude Drop-off ZIP/ }),
    ).toBeVisible();
    await menu.getByRole("menuitem", { name: "Manage columns" }).tap();
    await expect(menu).toHaveCount(0);
  });
});
