import { choose } from "./table-select";
import { expect, test } from "@playwright/test";
import { trip, tripPreviewResponse } from "../trip-fixture";

test("pausing a trip filter survives edits, reload and browser history", async ({
  page,
}) => {
  const rows = [trip, { ...trip, trip_id: "second", fare: 25 }];
  let requests = 0;
  await page.route("**/api/trips**", (route) => {
    requests++;
    return route.fulfill(tripPreviewResponse(rows));
  });
  const preview = JSON.stringify({
    match: "any",
    filters: [{ field: "fare", op: "gte", values: ["20"] }],
    sorts: [],
  });
  await page.goto("/trips?" + new URLSearchParams({ preview }));
  const table = page.getByRole("table", { name: "Matching trips" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(table.getByRole("row")).toHaveCount(2);
  await button("Pause Fare at least $20").press("Enter");
  await expect(table.getByRole("row")).toHaveCount(3);
  await button("Paused · Fare at least $20").click();
  const form = page.getByRole("form", { name: "Edit filter" });
  await choose(form.getByLabel("Condition"), "less than");
  await form.getByLabel("Value", { exact: true }).fill("15");
  await button("Save paused filter").click();
  await expect(button("Resume Fare less than $15")).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(3);
  expect(requests).toBe(1);
  await page.reload();
  await expect(table.getByRole("row")).toHaveCount(3);
  await button("Resume Fare less than $15").click();
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByText("$12.00")).toBeVisible();
  await page.goBack();
  await expect(button("Resume Fare less than $15")).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(3);
});
