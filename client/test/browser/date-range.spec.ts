import { expectUncovered } from "./layout";
import { expect, type Page, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/metadata", (route) =>
    route.fulfill({
      json: { from: "2016-01-03", to: "2016-02-25", trips: 21932 },
    }),
  );
});

async function openTrips(page: Page, query = "zip=10001") {
  await page.goto(`/trips?${query}`);
  await expect(
    page.getByRole("button", { name: "Choose start date" }),
  ).toBeEnabled();
}

for (const timezoneId of ["Europe/Berlin", "America/Los_Angeles"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });

    test("applies typed calendar dates without shifting dates and restores them on reload @webkit", async ({
      page,
    }) => {
      await openTrips(page);
      const start = page.getByLabel("Pickup start date", { exact: true });
      const end = page.getByLabel("Pickup end date", { exact: true });
      await start.fill("2016-01-10");
      await end.fill("2016-02-20");
      await expect(page).toHaveURL(/\/trips\?zip=10001$/);
      await page.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(page).toHaveURL(
        /\/trips\?from=2016-01-10&to=2016-02-20&zip=10001$/,
      );
      await page.reload();
      await expect(start).toHaveValue("2016-01-10");
      await expect(end).toHaveValue("2016-02-20");
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      await expect(page).toHaveURL(/\/trips$/);
      await expect(start).toHaveValue("");
      await expect(end).toHaveValue("");
      await expect(page.getByLabel("Pickup ZIP code")).toHaveValue("");
    });
  });
}

test("date fields fit a mobile screen and apply a range @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openTrips(page);
  for (const label of ["Pickup start date", "Pickup end date"]) {
    const input = page.getByLabel(label);
    await expectUncovered(input);
  }
  await page.getByLabel("Pickup start date").fill("2016-01-31");
  await page.getByLabel("Pickup end date").fill("2016-02-01");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(
    /\/trips\?from=2016-01-31&to=2016-02-01&zip=10001$/,
  );
});

test("calendars open within the dataset and disable out-of-range dates before selection @webkit", async ({
  page,
}) => {
  await openTrips(page);
  const start = page.getByLabel("Pickup start date", { exact: true });
  await expect(start).toHaveValue("");
  await page.getByRole("button", { name: "Choose start date" }).click();
  const calendar = page.getByRole("dialog", {
    name: "Choose start date",
    exact: true,
  });
  await expect(
    calendar.getByLabel("Calendar month", { exact: true }),
  ).toHaveValue("2016-01");
  await expect(
    calendar.getByRole("button", { name: "Previous month", exact: true }),
  ).toBeDisabled();
  const disallowed = calendar.getByRole("button", { name: /January 2, 2016/ });
  await expect(disallowed).toBeDisabled();
  await expect(start).toHaveValue("");
  await expect(calendar.getByRole("grid")).toBeVisible();
  await calendar.getByRole("button", { name: /January 3, 2016/ }).click();
  await expect(start).toHaveValue("2016-01-03");
  await expect(calendar).toHaveCount(0);
  await page
    .getByRole("button", { name: "Choose end date", exact: true })
    .click();
  const endCalendar = page.getByRole("dialog", {
    name: "Choose end date",
    exact: true,
  });
  await expect(
    endCalendar.getByLabel("Calendar month", { exact: true }),
  ).toHaveValue("2016-02");
  await expect(
    endCalendar.getByRole("button", { name: /February 26, 2016/ }),
  ).toBeDisabled();
  await expect(
    endCalendar.getByRole("button", { name: "Next month", exact: true }),
  ).toBeDisabled();
});

test("each endpoint constrains the other and the calendar can clear a date", async ({
  page,
}) => {
  await openTrips(page, "from=2016-01-10&to=2016-01-20");
  await page
    .getByRole("button", { name: "Choose start date", exact: true })
    .click();
  const startCalendar = page.getByRole("dialog", {
    name: "Choose start date",
    exact: true,
  });
  await expect(
    startCalendar.getByRole("button", { name: /January 21, 2016/ }),
  ).toBeDisabled();
  await startCalendar
    .getByRole("button", { name: "Clear date", exact: true })
    .click();
  await expect(
    page.getByLabel("Pickup start date", { exact: true }),
  ).toHaveValue("");
  await expect(startCalendar).toHaveCount(0);
  await page
    .getByLabel("Pickup start date", { exact: true })
    .fill("2016-01-10");
  await page
    .getByRole("button", { name: "Choose end date", exact: true })
    .click();
  const endCalendar = page.getByRole("dialog", {
    name: "Choose end date",
    exact: true,
  });
  await expect(
    endCalendar.getByRole("button", { name: /January 9, 2016/ }),
  ).toBeDisabled();
  await expect(
    endCalendar.getByRole("button", { name: /January 10, 2016/ }),
  ).toBeEnabled();
});

test("calendar keyboard navigation cannot cross the earliest allowed date @webkit", async ({
  page,
}) => {
  await openTrips(page);
  await page
    .getByRole("button", { name: "Choose start date", exact: true })
    .click();
  const calendar = page.getByRole("dialog", {
    name: "Choose start date",
    exact: true,
  });
  await expect(
    calendar.getByRole("button", { name: /January 3, 2016/ }),
  ).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(
    page.getByLabel("Pickup start date", { exact: true }),
  ).toHaveValue("2016-01-03");
  await expect(calendar).toHaveCount(0);
});

test("reopening after typed edits shows a valid date without silently selecting it @webkit", async ({
  page,
}) => {
  await openTrips(page);
  const start = page.getByLabel("Pickup start date", { exact: true });
  const end = page.getByLabel("Pickup end date", { exact: true });
  await start.fill("2026-11-15");
  await end.fill("2016-01-20");
  await page
    .getByRole("button", { name: "Choose start date", exact: true })
    .click();
  const calendar = page.getByRole("dialog", {
    name: "Choose start date",
    exact: true,
  });
  await expect(
    calendar.getByLabel("Calendar month", { exact: true }),
  ).toHaveValue("2016-01");
  await expect(
    calendar.getByRole("button", { name: /January 21, 2016/ }),
  ).toBeDisabled();
  await expect(start).toHaveValue("2026-11-15");
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Choose start date", exact: true }),
  ).toBeFocused();
  await start.fill("");
  await page
    .getByRole("button", { name: "Choose start date", exact: true })
    .click();
  await expect(
    calendar.getByLabel("Calendar month", { exact: true }),
  ).toHaveValue("2016-01");
  await expect(
    calendar.getByRole("button", { name: /January 3, 2016/ }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(start).toHaveValue("2016-01-03");
});
