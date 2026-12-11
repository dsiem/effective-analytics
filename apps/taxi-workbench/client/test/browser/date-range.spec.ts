import { expectUncovered } from "./layout";
import {
  openPickupDateFields,
  openPickupDates,
  pickupDateTrigger,
} from "./pickup-dates";
import { expect, type Page, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-03", to: "2016-02-25", trips: 21932 },
    }),
  );
});

async function openTrips(page: Page) {
  const metadata = page.waitForResponse("**/api/metadata");
  await page.goto("/trips?zip=10001");
  await metadata;
}

test("an out-of-bounds end date describes the correction on the trigger and the end input", async ({
  page,
}) => {
  await openTrips(page);
  const popup = await openPickupDateFields(page);
  const start = popup.getByRole("textbox", { name: "Pickup start date" });
  const end = popup.getByRole("textbox", { name: "Pickup end date" });
  await start.fill("2016-01-03");
  await end.fill("2016-02-26");
  await popup.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const message = "Choose an end date between 2016-01-03 and 2016-02-25.";
  await expect(pickupDateTrigger(page)).toHaveAccessibleDescription(message);
  await openPickupDateFields(page);
  await expect(end).toHaveAccessibleDescription(message);
  await expect(end).toHaveAttribute("aria-invalid", "true");
  await expect(start).not.toHaveAttribute("aria-invalid", "true");
  await end.fill("2016-02-25");
  await expect(end).toHaveAccessibleDescription("");
});

for (const timezoneId of ["Europe/Berlin", "America/Los_Angeles"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });

    test("applies typed dates without shifting them and restores the range on reload @webkit", async ({
      page,
    }) => {
      await openTrips(page);
      await expect(
        page.getByRole("textbox", { name: /Pickup (start|end) date/ }),
      ).toHaveCount(0);
      const fields = await openPickupDateFields(page);
      const start = fields.getByRole("textbox", { name: "Pickup start date" });
      const end = fields.getByRole("textbox", { name: "Pickup end date" });
      await start.fill("2016-01-10");
      await end.fill("2016-02-20");
      await fields.getByRole("button", { name: "Done" }).click();
      await expect(pickupDateTrigger(page)).toBeFocused();
      await expect(page).toHaveURL("/trips?zip=10001");
      await page.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(page).toHaveURL(
        "/trips?from=2016-01-10&to=2016-02-20&zip=10001",
      );
      await page.reload();
      await expect(pickupDateTrigger(page)).toContainText(
        /Jan 10\s*–\s*Feb 20, 2016/,
      );
      await openPickupDateFields(page);
      await expect(start).toHaveValue("2016-01-10");
      await expect(end).toHaveValue("2016-02-20");
    });
  });
}

test("the calendar and typed date fields fit a mobile screen @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openTrips(page);
  const calendar = await openPickupDates(page);
  await expectUncovered(calendar.getByRole("grid"));
  await calendar.getByRole("button", { name: "Type dates" }).click();
  const start = calendar.getByRole("textbox", { name: "Pickup start date" });
  const end = calendar.getByRole("textbox", { name: "Pickup end date" });
  await expect(start).toBeFocused();
  await expectUncovered(start);
  await expectUncovered(end);
});

test("the shared calendar enforces dataset bounds and picks a cross-month range @webkit", async ({
  page,
}) => {
  await openTrips(page);
  const trigger = pickupDateTrigger(page);
  const calendar = await openPickupDates(page);
  const month = calendar.getByLabel("Calendar month", { exact: true });
  const previous = calendar.getByRole("button", { name: "Previous month" });
  const next = calendar.getByRole("button", { name: "Next month" });
  await expect(month).toHaveValue("2016-01");
  await expect(previous).toBeDisabled();
  await expect(
    calendar.getByRole("button", { name: /January 2, 2016/ }),
  ).toBeDisabled();

  await next.click();
  await expect(month).toHaveValue("2016-02");
  await expect(next).toBeDisabled();
  await expect(
    calendar.getByRole("button", { name: /February 26, 2016/ }),
  ).toBeDisabled();
  await calendar.getByRole("button", { name: /February 25, 2016/ }).click();
  await expect(trigger).toContainText("All dates");
  await previous.click();
  await calendar.getByRole("button", { name: /January 3, 2016/ }).click();
  await expect(calendar).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText(/Jan 3\s*–\s*Feb 25, 2016/);
  await expect(page).toHaveURL("/trips?zip=10001");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(
    "/trips?from=2016-01-03&to=2016-02-25&zip=10001",
  );
});

test("typed dates are selected in the calendar and can be cleared together", async ({
  page,
}) => {
  await openTrips(page);
  const calendar = await openPickupDateFields(page);
  await calendar.getByLabel("Pickup start date").fill("2016-01-10");
  await calendar.getByLabel("Pickup end date").fill("2016-01-20");
  await calendar.getByRole("button", { name: "Show calendar" }).click();
  const selectedDays = calendar.getByRole("gridcell", { selected: true });
  await expect(selectedDays).toHaveCount(11);
  await expect(
    selectedDays.getByRole("button", { name: /January 10, 2016/ }),
  ).toBeFocused();
  await expect(
    selectedDays.getByRole("button", { name: /January 20, 2016/ }),
  ).toBeVisible();
  await calendar.getByRole("button", { name: "Clear date range" }).click();
  await expect(calendar).toHaveCount(0);
  await expect(pickupDateTrigger(page)).toContainText("All dates");
});

test("keyboard range selection stays in bounds and Escape cancels a partial pick @webkit", async ({
  page,
}) => {
  await openTrips(page);
  const trigger = pickupDateTrigger(page);
  const calendar = await openPickupDates(page);
  const firstDay = calendar.getByRole("button", { name: /January 3, 2016/ });
  await expect(firstDay).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(firstDay).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(calendar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("All dates");

  await page.keyboard.press("Enter");
  await expect(firstDay).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(calendar).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(calendar).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText(/Jan 4\s*–\s*5, 2016/);
});

test("returning to the calendar preserves invalid typed input @webkit", async ({
  page,
}) => {
  await openTrips(page);
  const calendar = await openPickupDateFields(page);
  const start = calendar.getByLabel("Pickup start date");
  const end = calendar.getByLabel("Pickup end date");
  await start.fill("2026-11-15");
  await end.fill("2016-01-20");
  await calendar.getByRole("button", { name: "Show calendar" }).click();
  await expect(calendar.getByLabel("Calendar month")).toHaveValue("2016-01");
  await expect(calendar.getByRole("gridcell", { selected: true })).toHaveCount(
    0,
  );
  await calendar.getByRole("button", { name: "Type dates" }).click();
  await expect(start).toHaveValue("2026-11-15");
  await expect(end).toHaveValue("2016-01-20");
});
