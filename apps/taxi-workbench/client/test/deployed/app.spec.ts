import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { Schema } from "effect";
import { DatasetMetadata } from "@effective-analytics/taxi-contracts/dataset";
import { SavedFiltersPage } from "@effective-analytics/taxi-contracts/saved-filters";
import { choose } from "../browser/table-select";

const pickupDate = process.env.DATABRICKS_APP_TEST_DATE ?? "2016-01-15";
const date = new URLSearchParams({
  from: pickupDate,
  to: pickupDate,
}).toString();
const pickupZip = "10001";
const filters = `${date}&zip=${pickupZip}`;
const warehouseTimeout = 130_000;

async function openApp(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(
    page,
    "Sign in again if your Databricks browser session expired",
  ).toHaveURL(path, { timeout: 5_000 });
  await expect(
    page.getByLabel(/^Signed in as /),
    "Databricks should forward the signed-in viewer to the app",
  ).toBeVisible();
}

test("filters and scrolls live trip records and opens their source details", async ({
  page,
}) => {
  await openApp(page, `/trips?${date}`);
  await page.getByLabel("Pickup ZIP code").fill(pickupZip);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(`/trips?${filters}`);

  const table = page.getByRole("table", {
    name: "Matching trips",
    exact: true,
  });
  const routes = table.getByRole("cell", { name: /^10001 → / });
  await expect(routes.first()).toBeVisible({ timeout: warehouseTimeout });
  const scroller = page.getByRole("region", {
    name: "Scrollable trip records",
  });
  await scroller.focus();
  await page.keyboard.press("PageDown");
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expect(routes.first()).toBeVisible();
  expect(await routes.count()).toBe(
    await table
      .getByRole("button", { name: /^Details and comments for trip/ })
      .count(),
  );

  await table
    .getByRole("button", { name: /^Details and comments for trip/ })
    .first()
    .click();
  const details = page.getByRole("dialog", {
    name: "Record details",
    exact: true,
  });
  const source = details.getByText("Source details", { exact: true });
  await expect(source).toBeVisible({ timeout: warehouseTimeout });
  await source.click();
  await expect(
    details.getByText(/^yellow_tripdata_\d{4}-(0[1-9]|1[0-2])\.csv\.gz$/),
  ).toBeVisible();
});

test("loads live pickup and drop-off hotspots", async ({ page }) => {
  await openApp(page, `/hotspots?${filters}`);
  await expect(
    page.getByRole("button", { name: /^Area 1, .+ pickups$/ }),
  ).toBeVisible({
    timeout: warehouseTimeout,
  });
  const dropoffs = page.getByRole("radio", { name: "Drop-offs", exact: true });
  await dropoffs.click();
  await expect(dropoffs).toHaveAttribute("aria-checked", "true");
  await expect(
    page.getByRole("button", { name: /^Area 1, .+ drop-offs$/ }),
  ).toBeVisible({
    timeout: warehouseTimeout,
  });
});

for (const mode of ["Chat", "Agent"]) {
  test(`Genie ${mode} counts all trips`, async ({ page }) => {
    await openApp(page, "/");
    const metadata = await page.request.get("/api/metadata");
    await expect(metadata).toBeOK();
    const { trips } = Schema.decodeUnknownSync(DatasetMetadata)(
      await metadata.json(),
    );

    await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
    const genie = page.getByRole("dialog", { name: "Genie", exact: true });
    await choose(genie.getByLabel("Genie mode"), mode);
    await genie
      .getByLabel("Ask a question about taxi data")
      .fill(
        "Count all rows in the trips table, ignoring view filters. Return one row with a single column named total_trips.",
      );
    await genie.getByRole("button", { name: "Send question" }).click();

    const results = genie.locator(".query-result");
    const error = genie.getByRole("alert");
    await results.or(error).first().waitFor({ timeout: 0 });
    expect(await error.allTextContents()).toEqual([]);
    const aggregate = results.filter({
      has: page.getByRole("columnheader", { name: "total_trips", exact: true }),
    });
    await expect(aggregate).toHaveCount(1);
    await expect(aggregate.getByRole("status")).toHaveText("1 row");
    const headers = await aggregate.getByRole("columnheader").allTextContents();
    const cells = await aggregate.getByRole("cell").allTextContents();
    expect(cells[headers.indexOf("total_trips")]).toBe(String(trips));
  });
}

test("reopens a saved filter after a full reload", async ({ page }) => {
  await openApp(page, `/trips?${filters}`);
  await page.getByRole("button", { name: "Save filters", exact: true }).click();
  const editor = page.getByRole("dialog", {
    name: "Name these filters",
    exact: true,
  });
  await expect(editor.getByRole("radio", { name: "Private" })).toBeChecked();
  const title = `Browser E2E ${randomUUID()}`;
  await editor.getByLabel("Filter name", { exact: true }).fill(title);

  try {
    await editor
      .getByRole("button", { name: "Save filters", exact: true })
      .click();
    await expect(editor).toBeHidden();
    await page.goto(`/trips?${date}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("Pickup ZIP code")).toHaveValue("");
    await page
      .getByRole("button", { name: "Saved filters", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Saved filters",
      exact: true,
    });
    await picker
      .getByRole("searchbox", { name: "Search all saved filters" })
      .fill(title);
    const saved = picker.getByRole("button", {
      name: `Apply saved filters for ${title}`,
      exact: true,
    });
    await expect(saved).toContainText("Private");
    await saved.click();
    await expect(page).toHaveURL(`/trips?${filters}`);
    await expect(page.getByLabel("Pickup ZIP code")).toHaveValue(pickupZip);
  } finally {
    await test.step("Clean up the temporary saved filter", async () => {
      const lookup = await page.request.get("/api/saved-filters", {
        params: { q: title },
        maxRedirects: 0,
        timeout: 15_000,
      });
      expect(lookup.status(), "Find the temporary saved filter").toBe(200);
      const { rows } = Schema.decodeUnknownSync(SavedFiltersPage)(
        await lookup.json(),
      );
      const saved = rows.find((row) => row.title === title);
      if (saved) {
        const deletion = await page.request.delete(
          `/api/saved-filters/${saved.id}`,
          {
            params: { version: saved.version },
            maxRedirects: 0,
            timeout: 15_000,
          },
        );
        expect(deletion.status(), "Delete the temporary saved filter").toBe(
          200,
        );
      }
    });
  }
});
