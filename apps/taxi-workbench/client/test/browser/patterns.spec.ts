import { expect, test } from "@playwright/test";
import {
  decodeRefinement,
  refineTrips,
} from "@effective-analytics/taxi-contracts/trips";
import { patterns, matchingTrips } from "../../demo/fixtures";
import { tripPreviewResponse } from "../trip-fixture";
import { fitsViewport } from "./layout";

test("linked charts keep the pickup scope and drill into the exact records @webkit", async ({
  page,
}) => {
  const scope = { from: "2016-01-04", zip: "10001" };
  const rows = matchingTrips(scope);
  const requests: string[] = [];
  await page.route("**/api/patterns**", (route) => {
    requests.push(new URL(route.request().url()).search);
    return route.fulfill({ json: patterns(rows) });
  });
  await page.route("**/api/trips**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("zip")).toEqual(scope.zip);
    expect(params.get("from")).toEqual(scope.from);
    const rules = decodeRefinement(params.get("refine")!);
    return route.fulfill(tripPreviewResponse(refineTrips(rows, rules)));
  });
  await page.goto("/patterns?from=2016-01-04&zip=10001");
  const cell = page.getByRole("button", { name: /6–9 dollars · 1–2 miles/ });
  await cell.focus();
  await page.keyboard.press("Enter");
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("radio", { name: "Revenue" }).click();
  await page.getByRole("button", { name: /10–15 minutes/ }).click();
  const matches = rows.filter(
    (t) => t.fare < 9 && t.distance < 2 && t.duration < 15,
  );
  await expect(page.locator(".pattern-stats dd").first()).toHaveText(
    String(matches.length),
  );
  expect(requests).toEqual(["?from=2016-01-04&zip=10001"]);
  await expect(page).toHaveURL(/durationBand=2/);
  const link = page.url();
  await page.getByRole("link", { name: "View trips" }).click();
  await expect(
    page.getByText(`${matches.length} trips`, { exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(link);
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("radio", { name: "Revenue" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.locator(".pattern-stats dd").first()).toHaveText(
    String(rows.length),
  );
  await page.getByRole("button", { name: "Distance 1–2 miles" }).click();
  await expect(page.locator(".pattern-stats dd").first()).toHaveText(
    String(rows.filter((t) => t.distance < 2).length),
  );
});

test("patterns fit a phone and allow recovery from an empty selection @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/patterns**", (route) =>
    route.fulfill({
      json: [
        {
          distanceBand: 1,
          fareBand: 3,
          durationBand: 1,
          trips: 12345678,
          revenue: 154320975.5,
          miles: 16000000,
          minutes: 82000000,
        },
        {
          distanceBand: 4,
          fareBand: 4,
          durationBand: 2,
          trips: 15,
          revenue: 245,
          miles: 68,
          minutes: 185,
        },
      ],
    }),
  );
  await page.goto("/patterns?distanceBand=7&metric=revenue");
  await expect(page.getByText("No matching trips")).toBeVisible();
  await expect(page.getByRole("link", { name: "View trips" })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByRole("link", { name: "View trips" })).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: /15–18 dollars · 4–5 miles/ })
      .getByText("245", { exact: true }),
  ).toBeVisible();
  await fitsViewport(page);
});
