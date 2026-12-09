import { choose } from "./picker-test";
import { expect, test, type Page } from "@playwright/test";

const trigger = (page: Page) =>
  page.getByRole("button", { name: /^Investigation conclusion/ });
const inspector = (page: Page) =>
  page.getByRole("dialog", { name: "Investigation context" });
const openConclusion = async (page: Page, action?: string) => {
  await trigger(page).click();
  if (action)
    await inspector(page).getByRole("button", { name: action }).click();
};

test("a conclusion draft survives reload and its saved version can be included in an assignment", async ({
  page,
  context,
}) => {
  const url = "/#telemetry?incident=INC-1112&lens=evidence";
  await page.goto(url);
  await openConclusion(page);
  await expect(inspector(page).getByText("No conclusion saved.")).toBeVisible();
  await expect(page.getByLabel("Likely cause")).toBeHidden();
  await inspector(page)
    .getByRole("button", { name: "Write conclusion" })
    .click();
  const cause = page.getByLabel("Likely cause", { exact: true });
  await cause.fill("A new collector may have saturated the CPU");
  await page
    .getByLabel("Contradictory observations")
    .fill("One spike predates the rollout");
  await page.getByLabel("Open questions").fill("Did peer CPU change?");
  await page.reload();
  await expect(trigger(page)).toContainText("Draft");
  await openConclusion(page, "Resume draft");
  await expect(cause).toHaveValue("A new collector may have saturated the CPU");
  await page
    .getByRole("button", { name: "Save conclusion", exact: true })
    .click();
  await expect(
    page.getByText("Investigation conclusion saved.", { exact: true }),
  ).toBeVisible();

  const reader = await context.newPage();
  await reader.goto(url);
  await openConclusion(reader);
  await expect(inspector(reader)).toContainText("A new collector");
  await expect(reader.getByLabel("Likely cause")).toBeHidden();
  await inspector(reader)
    .getByRole("button", { name: "Close investigation context" })
    .click();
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
  await openConclusion(reader, "Edit conclusion");
  await reader.getByLabel("Open questions").fill("Which version was running?");
  await reader
    .getByRole("navigation", { name: "Investigation context views" })
    .getByRole("button", { name: "Related incidents" })
    .click();
  await reader
    .getByRole("navigation", { name: "Investigation context views" })
    .getByRole("button", { name: "Conclusion", exact: true })
    .click();
  await inspector(reader).getByRole("button", { name: "Resume draft" }).click();
  await expect(reader.getByLabel("Open questions")).toHaveValue(
    "Which version was running?",
  );
  await page.reload();
  await openConclusion(page, "Edit conclusion");
  await page.getByLabel("Open questions").fill("How many devices recovered?");
  await page
    .getByRole("button", { name: "Save conclusion", exact: true })
    .click();
  await expect(
    page.getByText("Investigation conclusion saved.", { exact: true }),
  ).toBeVisible();
  await expect(trigger(page)).not.toContainText("Draft");
  await reader.reload();
  await openConclusion(reader, "Resume draft");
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
