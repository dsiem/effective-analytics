import type { Page } from "@playwright/test";

export async function savedViewAction(
  page: Page,
  view: string,
  action: "Edit" | "Delete",
) {
  await page
    .getByRole("button", { name: `More actions for ${view}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
