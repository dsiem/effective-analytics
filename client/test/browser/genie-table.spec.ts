import { choose } from "./table-select";
import { expect, test } from "@playwright/test";

test("Genie filters and sorts each returned result independently @webkit", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const queries = ["Sample A", "Sample B"].map((description) => ({
      description,
      columns: ["ZIP", "Fare"],
      rows: [
        ["00123", "2"],
        ["10001", null],
        ["10001", "10"],
      ],
      truncated: true,
      sql: "SELECT zip, fare FROM trips",
    }));
    sessionStorage.setItem(
      "databricks-effect-app.genie.v1",
      JSON.stringify([
        {
          id: "saved-turn",
          question: "Compare fares",
          state: "complete",
          reply: {
            conversationId: "conversation",
            messageId: "message",
            text: "Returned samples",
            queries,
          },
        },
      ]),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Ask Genie", exact: true }).click();
  const genie = page.getByRole("dialog", { name: "Genie", exact: true });
  const first = genie.getByRole("table", { name: "Sample A" });
  const second = genie.getByRole("table", { name: "Sample B" });
  await first.getByRole("button", { name: /Sort by Fare/i }).click();
  await expect(first.getByRole("columnheader").last()).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await expect(first.getByRole("cell")).toHaveText([
    "10001",
    "10",
    "00123",
    "2",
    "10001",
    "—",
  ]);
  await genie
    .getByRole("button", { name: "Filter", exact: true })
    .first()
    .click();
  await choose(genie.getByLabel("Filter column"), "Fare");
  await choose(genie.getByLabel("Condition"), "is empty");
  await genie.getByRole("button", { name: "Apply filter" }).click();
  await expect(first.getByRole("cell")).toHaveText(["10001", "—"]);
  await expect(genie.getByText("1 of 3 returned rows")).toBeVisible();
  await genie
    .getByRole("button", { name: "Explore", exact: true })
    .first()
    .click();
  const panel = genie.getByRole("complementary", { name: "Table tools" });
  await expect(panel.getByText("3 loaded rows · 1 empty")).toBeVisible();
  const condition = panel.getByRole("combobox", { name: "Condition" });
  await condition.press("Enter");
  await expect(panel.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("listbox")).toBeHidden();
  await expect(condition).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(genie).toBeVisible();
  const trigger = second.getByRole("button", { name: "Filter Fare" });
  await trigger.click();
  await genie.getByLabel("Condition").press("Escape");
  await expect(genie).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(second.getByRole("cell")).toHaveText([
    "00123",
    "2",
    "10001",
    "—",
    "10001",
    "10",
  ]);
});
