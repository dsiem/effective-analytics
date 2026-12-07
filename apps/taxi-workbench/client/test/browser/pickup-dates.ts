import { expect, type Locator, type Page } from "@playwright/test";

export const pickupDateTrigger = (scope: Page | Locator) =>
  scope.getByRole("button", { name: /^Pickup dates\b/ });

export async function openPickupDates(page: Page) {
  await pickupDateTrigger(page).click();
  return page.getByRole("dialog", { name: "Pickup dates", exact: true });
}

export async function openPickupDateFields(page: Page) {
  const dialog = await openPickupDates(page);
  const typeDates = dialog.getByRole("button", { name: "Type dates" });
  const start = dialog.getByRole("textbox", { name: "Pickup start date" });
  await expect(typeDates.or(start)).toBeVisible();
  if (await typeDates.isVisible()) await typeDates.click();
  await expect(start).toBeVisible();
  return dialog;
}
