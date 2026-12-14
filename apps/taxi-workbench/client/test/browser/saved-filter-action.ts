import type { Page } from "@playwright/test";

export async function savedFilterAction(
  page: Page,
  filterName: string,
  action: "Edit" | "Delete",
) {
  await page
    .getByRole("button", {
      name: `More actions for ${filterName}`,
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
