import { expect, type Page } from "@playwright/test";

export async function settledFormDialog(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name, exact: true });
  // The kit applies initial focus on the first animation frame after showing the portal.
  await expect(
    dialog.locator(".dialog-panel:not([data-starting-style])"),
  ).toBeVisible();
  return dialog;
}
