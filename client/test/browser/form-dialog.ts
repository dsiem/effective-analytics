import { expect, type Page } from "@playwright/test";

export async function settledFormDialog(page: Page, name: string) {
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(dialog.getByRole("textbox").first()).toBeFocused();
  return dialog;
}
