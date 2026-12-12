import { expect, test } from "@playwright/test";

test("find the highest daily output by sorting the energy column", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Examples" })).toHaveAttribute(
    "href",
    "https://dsiem.github.io/effective-analytics/",
  );
  const readings = page.getByRole("table", {
    name: "Daily rooftop solar readings",
  });
  const first = readings.getByRole("row").nth(1);
  await expect(first.getByRole("cell", { name: "86" })).toBeVisible();
  await readings.getByRole("button", { name: "Sort by Energy (kWh)" }).click();
  await expect(first.getByRole("cell", { name: "136" })).toBeVisible();
  await expect(first.getByRole("cell", { name: "Market" })).toBeVisible();
});

test("the sort column picker puts the current column first and follows that order by keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sort by Energy (kWh)" }).click();
  await page.getByRole("button", { name: "Sort order" }).click();
  const column = page.getByRole("combobox", { name: "Sort column 1" });
  await column.press("Enter");
  await expect(page.getByRole("option")).toHaveText([
    "Energy (kWh)",
    "Date",
    "Roof",
    "Weather",
    "Peak (kW)",
  ]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(column).toHaveText("Date");
});
