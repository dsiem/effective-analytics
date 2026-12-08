import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("review exposes policy edits before testing and previews their classification impact", async ({
  page,
  request,
}) => {
  const snapshot: Snapshot = await (await request.get("/api/incidents")).json();
  const rule = snapshot.workspace.rules.find((item) => item.id === "cpu")!;
  const saved = await request.post("/api/incidents", {
    data: {
      revision: snapshot.revision,
      change: {
        kind: "rule",
        rule: { ...rule, severity: "Low", autoResolve: "Expected behavior" },
      },
    },
  });
  expect(saved.ok()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#rule/cpu?view=review");
  const proposed = page
    .locator(".ir-review-card")
    .filter({ has: page.getByRole("heading", { name: /Proposed changes/ }) });
  await expect(
    proposed.getByText("Latest\nExpected behavior", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Reference checks not run")).toBeVisible();
  await page
    .getByRole("button", { name: /^Compare v\d+ with v\d+$/ })
    .first()
    .click();
  const impact = page.locator(".ir-impact");
  await expect(
    impact.getByRole("heading", {
      name: "Classification impact · reference preview",
    }),
  ).toBeVisible({ timeout: 15000 });
  await expect(impact).toContainText("Resolve: Expected behavior");
  const totals = impact.getByRole("table", {
    name: "Projected classification totals",
  });
  const automatic = totals.getByRole("row", { name: /Automatic resolutions/ });
  await expect(automatic.getByRole("cell").nth(1)).toHaveText("0");
  const latest = Number(await automatic.getByRole("cell").nth(2).innerText());
  expect(latest).toBeGreaterThan(0);
  await expect(automatic.getByRole("cell").last()).toHaveText("+" + latest);
  await expect(
    totals
      .getByRole("row", { name: /Matching openings/ })
      .getByRole("cell")
      .last(),
  ).toHaveText("0");
});
