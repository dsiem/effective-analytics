import { choose } from "./table-select";
import { expect, test, type Page } from "@playwright/test";

async function openResults(page: Page, repeatReply = false) {
  await page.addInitScript((repeatReply) => {
    const queries = ["Sample A", "Sample B"].map((description) => ({
      description,
      columns: [
        { name: "ZIP", kind: "text" },
        { name: "Fare", kind: "number" },
      ],
      rows: [
        ["00123", "2"],
        ["10001", null],
        ["10001", "10"],
      ],
      truncated: true,
      sql: "SELECT zip, fare FROM trips",
    }));
    const turn = {
      id: "saved-turn",
      question: "Compare fares",
      state: "complete",
      reply: {
        conversationId: "conversation",
        messageId: "message",
        text: "Returned samples",
        queries,
      },
    };
    sessionStorage.setItem(
      "databricks-effect-app.genie.v2",
      JSON.stringify(
        repeatReply ? [turn, { ...turn, id: "another-turn" }] : [turn],
      ),
    );
  }, repeatReply);
  await page.goto("/");
  await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
  const genie = page.getByRole("dialog", { name: "Genie", exact: true });
  const first = genie.getByRole("table", { name: "Sample A" });
  const second = genie.getByRole("table", { name: "Sample B" });
  const filter = genie
    .getByRole("button", { name: "Filter", exact: true })
    .first();
  return { genie, first, second, filter };
}

test("a quick filter stays in the answer heading and only affects that result @webkit", async ({
  page,
}) => {
  const { genie, first, second, filter } = await openResults(page);
  await expect(first).toBeVisible();
  const top = (await first.boundingBox())!.y;
  await filter.click();
  await choose(genie.getByLabel("Filter column"), "Fare");
  await choose(genie.getByLabel("Condition"), "empty");
  expect((await first.boundingBox())!.y).toBeCloseTo(top, 0);
  await genie.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(first.getByRole("cell")).toHaveText(["10001", "—"]);
  await expect(genie.getByText(/Partial.*1 of 3/)).toBeVisible();
  await expect(second.getByRole("cell")).toHaveText([
    "00123",
    "2",
    "10001",
    "—",
    "10001",
    "10",
  ]);
  await genie.getByRole("button", { name: "Clear answer filters" }).click();
  await expect(first.getByRole("row")).toHaveCount(4);
  await filter.click();
  await genie.getByLabel("Filter column").press("Escape");
  await expect(filter).toBeFocused();
});

test("opening an answer in the workspace preserves table edits in both directions @webkit", async ({
  page,
}) => {
  const { genie, first, second, filter } = await openResults(page);
  const fare = first.getByRole("columnheader").last();
  await first.getByRole("button", { name: /Sort by Fare/i }).click();
  await expect(fare).toHaveAttribute("aria-sort", "descending");
  await filter.click();
  await choose(genie.getByLabel("Filter column"), "Fare");
  const value = genie.getByLabel("Value", { exact: true });
  await value.fill("2");
  await value.press("Enter");
  const sorted = ["10001", "10", "00123", "2"];
  await expect(first.getByRole("cell")).toHaveText(sorted);

  const open = genie
    .getByRole("button", { name: "Open result in workspace" })
    .first();
  const back = genie.getByRole("button", { name: "Back to conversation" });
  const frame = (await page.locator(".wb-workspace-main").boundingBox())!;
  await open.click();
  await expect(back).toBeVisible();
  const answer = (await genie.boundingBox())!;
  expect(answer.x).toBe(frame.x + 1);
  expect(answer.width).toBe(frame.width - 2);
  await expect(genie).not.toHaveCSS("border-top-right-radius", "0px");
  await expect(second).toBeHidden();
  await expect(first.getByRole("cell")).toHaveText(sorted);
  await genie.getByRole("button", { name: "Explore", exact: true }).click();
  const panel = genie.getByRole("complementary", { name: "Table tools" });
  await expect(panel.getByText("3 loaded rows · 1 empty")).toBeVisible();
  const threshold = panel.getByLabel("Value", { exact: true });
  await expect(threshold).toHaveValue("2");
  await threshold.fill("10");
  await panel.getByRole("button", { name: "Apply filter" }).click();
  const condition = panel.getByRole("combobox", { name: "Condition" });
  await condition.press("Enter");
  await expect(panel.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("listbox")).toBeHidden();
  await expect(condition).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(back).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(open).toBeFocused();
  await expect(second).toBeVisible();
  await expect(first.getByRole("cell")).toHaveText(["10001", "10"]);
  await expect(fare).toHaveAttribute("aria-sort", "descending");
  await genie.getByRole("button", { name: "Clear answer filters" }).click();
  await expect(first.getByRole("cell")).toHaveText([...sorted, "10001", "—"]);
});

test("Back returns to the same answer and keeps the draft and reading position @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 440 });
  const { genie, second } = await openResults(page);
  const composer = genie.getByLabel("Ask a question about taxi data");
  await composer.fill("Compare these with last month");
  const open = genie
    .getByRole("button", { name: "Open result in workspace" })
    .last();
  await open.scrollIntoViewIfNeeded();
  const top = (await open.boundingBox())!.y;
  await open.click();
  await expect(second).toBeVisible();
  await genie.getByRole("button", { name: "Back to conversation" }).click();
  await expect(open).toBeFocused();
  await expect(composer).toHaveValue("Compare these with last month");
  expect((await open.boundingBox())!.y).toBeCloseTo(top, 0);
});

test("workspace navigation reveals the destination and keeps the answer available", async ({
  page,
}) => {
  const { genie, first } = await openResults(page);
  await genie
    .getByRole("button", { name: "Open result in workspace" })
    .first()
    .click();
  await page.getByRole("link", { name: "Trip explorer" }).click();
  await expect(page.getByRole("main")).toBeVisible();
  await expect(first).toBeVisible();
  await expect(
    genie.getByRole("button", { name: "Back to conversation" }),
  ).toHaveCount(0);
});

test("a range survives returning to the compact answer and reopening its editor", async ({
  page,
}) => {
  const { genie, first } = await openResults(page);
  const open = genie
    .getByRole("button", { name: "Open result in workspace" })
    .first();
  await open.click();
  await first.getByRole("button", { name: "Filter Fare" }).click();
  const editor = page.getByRole("form", { name: "Edit filter" });
  await choose(editor.getByLabel("Condition"), "between");
  await editor.getByLabel("From").fill("1");
  await editor.getByLabel("Through").fill("5");
  await editor.getByRole("button", { name: "Apply filter" }).click();
  await genie.getByRole("button", { name: "Back to conversation" }).click();
  await expect(first.getByRole("cell")).toHaveText(["00123", "2"]);
  await open.click();
  await first.getByRole("button", { name: "Filter Fare" }).click();
  await expect(editor.getByLabel("From")).toHaveValue("1");
  await expect(editor.getByLabel("Through")).toHaveValue("5");
});

test("a narrow Genie dialog can open an answer and return to chat @webkit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 });
  const { genie, first } = await openResults(page);
  await genie
    .getByRole("button", { name: "Open result in workspace" })
    .first()
    .click();
  await expect(first).toBeVisible();
  await genie.getByRole("button", { name: "Back to conversation" }).click();
  await expect(
    genie.getByLabel("Ask a question about taxi data"),
  ).toBeVisible();
});

test("opening a repeated reply shows only the selected turn", async ({
  page,
}) => {
  const { genie, first } = await openResults(page, true);
  await expect(first).toHaveCount(2);
  await genie
    .getByRole("button", { name: "Open result in workspace" })
    .first()
    .click();
  await expect(
    genie.getByRole("button", { name: "Back to conversation" }),
  ).toHaveCount(1);
  await expect(first).toHaveCount(1);
});

test("copy feedback belongs to the selected result @chromium", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write"]);
  const { genie } = await openResults(page);
  const details = genie.getByLabel("Result details", { exact: true });
  await details.first().click();
  await details.last().click();
  const copy = genie.getByRole("button", { name: "Copy SQL", exact: true });
  await copy.first().click();
  await expect(
    genie.getByRole("button", { name: "Copied", exact: true }),
  ).toHaveCount(1);
  await expect(copy).toHaveCount(1);
});

test("a filtered answer survives switching between dock and mobile dialog @webkit", async ({
  page,
}) => {
  const { genie, first, filter } = await openResults(page);
  await filter.click();
  await genie.getByLabel("Value", { exact: true }).fill("00123");
  await genie.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(first.getByRole("cell")).toHaveText(["00123", "2"]);
  await page.setViewportSize({ width: 390, height: 760 });
  await expect(genie).toHaveAttribute("aria-modal", "true");
  await genie
    .getByRole("button", { name: "Open result in workspace" })
    .first()
    .click();
  await expect(first.getByRole("cell")).toHaveText(["00123", "2"]);
  await genie.getByRole("button", { name: "Back to conversation" }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(genie).not.toHaveAttribute("aria-modal", "true");
  await expect(first.getByRole("cell")).toHaveText(["00123", "2"]);
  await page.getByRole("textbox", { name: "Pickup ZIP code" }).focus();
  await expect(
    page.getByRole("textbox", { name: "Pickup ZIP code" }),
  ).toBeFocused();
});

test("returning from Analysis runs leaves the source page visible", async ({
  page,
}) => {
  const { genie } = await openResults(page);
  await genie
    .getByRole("button", { name: "Open result in workspace" })
    .first()
    .click();
  await page.getByRole("link", { name: "Analysis runs", exact: true }).click();
  await expect(genie).toBeHidden();
  await page.getByRole("link", { name: "Trip overview", exact: true }).click();
  await expect(genie).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();
  await expect(
    genie.getByRole("button", { name: "Back to conversation" }),
  ).toHaveCount(0);
});
