import { expect, test } from "@playwright/test";

test("find the highest daily output by sorting the energy column", async ({
  page,
}) => {
  await page.goto("/");
  const readings = page.getByRole("table", {
    name: "Daily rooftop solar readings",
  });
  const first = readings.getByRole("row").nth(1);
  await expect(first.getByRole("cell", { name: "86" })).toBeVisible();
  await readings.getByRole("button", { name: "Sort by Energy (kWh)" }).click();
  await expect(first.getByRole("cell", { name: "136" })).toBeVisible();
  await expect(first.getByRole("cell", { name: "Market" })).toBeVisible();
});
