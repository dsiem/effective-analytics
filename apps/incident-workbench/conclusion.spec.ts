import { choose } from "./picker-test";
import { expect, test } from "@playwright/test";

test("a conclusion draft survives reload and its saved version can be included in an assignment", async ({
  page,
  context,
}) => {
  const url = "/#telemetry?incident=INC-1112&lens=evidence";
  await page.goto(url);
  const open = page
    .locator("summary")
    .filter({ hasText: "Investigation conclusion" });
  await open.click();
  const cause = page.getByLabel("Likely cause", { exact: true });
  await cause.fill("A new collector may have saturated the CPU");
  await page
    .getByLabel("Contradictory observations")
    .fill("One spike predates the rollout");
  await page.getByLabel("Open questions").fill("Did peer CPU change?");
  await page.reload();
  await expect(open).toContainText("Draft in this tab");
  await open.click();
  await expect(cause).toHaveValue("A new collector may have saturated the CPU");
  await page
    .getByRole("button", { name: "Save conclusion", exact: true })
    .click();
  await expect(
    page.getByText("Investigation conclusion saved.", { exact: true }),
  ).toBeVisible();

  const reader = await context.newPage();
  await reader.goto(url);
  await expect(
    reader.locator("summary").filter({ hasText: "Investigation conclusion" }),
  ).toContainText("A new collector");
  await choose(reader, "Assign INC-1112", "Alex Rivera");
  await reader
    .getByRole("button", { name: "Include investigation summary" })
    .click();
  const note = reader
    .getByRole("complementary", { name: "Incident details" })
    .getByLabel("Activity note");
  await expect(note).toHaveValue(
    /Contradictory observations\nOne spike predates the rollout/,
  );
  await expect(note).toHaveValue(/Did peer CPU change/);
  await reader
    .getByRole("button", { name: "Close incident details", exact: true })
    .click();
  await reader
    .locator("summary")
    .filter({ hasText: "Investigation conclusion" })
    .click();
  await reader.getByLabel("Open questions").fill("Which version was running?");
  await page.reload();
  await open.click();
  await page.getByLabel("Open questions").fill("How many devices recovered?");
  await page
    .getByRole("button", { name: "Save conclusion", exact: true })
    .click();
  await expect(
    page.getByText("Investigation conclusion saved.", { exact: true }),
  ).toBeVisible();
  await expect(open).not.toContainText("Draft in this tab");
  await reader.reload();
  await reader
    .locator("summary")
    .filter({ hasText: "Investigation conclusion" })
    .click();
  await expect(
    reader.getByText("The shared conclusion changed.", { exact: false }),
  ).toBeVisible();
  await expect(reader.getByLabel("Open questions")).toHaveValue(
    "Which version was running?",
  );
  const save = reader.getByRole("button", {
    name: "Save conclusion",
    exact: true,
  });
  await expect(save).toBeDisabled();
  await reader.getByRole("button", { name: "Keep my draft" }).click();
  await expect(save).toBeEnabled();
  await reader.close();
});
