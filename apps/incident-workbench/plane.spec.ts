import { expect, test } from "@playwright/test";

test("follow the early change, compare signals, pin and reopen evidence in a handoff", async ({
  page,
}) => {
  await page.goto("/#telemetry");
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  await expect(page.getByText(/10,320 series/)).toBeVisible();
  await button("Look 2 min earlier").click();
  await button(/Connection pool configuration/).click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
  await button("Add Pool limit").click();
  await page.getByLabel("Compare peers").check();
  await button("Pin evidence").click();
  await button(/Evidence · 1/).click();
  await page
    .getByLabel("Interpretation")
    .fill("Compare the rollback with queue recovery.");
  await button("Save interpretation").click();
  await expect(page.getByText("Interpretation saved.")).toBeVisible();
  await page.reload();
  await button("Revisit").click();
  await expect(page.getByLabel("Compare peers")).toBeChecked();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
  await button("Test hypotheses").click();
  await button("Run check").first().click();
  await expect(page.getByText("Supports the pool hypothesis")).toBeVisible();
  await button(/Inspect unaffected/).click();
  await expect(page.getByText("Earlier selection")).toBeVisible();
  await button("Run again").click();
  await expect(
    page.getByText("Insufficient evidence", { exact: true }),
  ).toBeVisible();
  await button("Pin check").click();
  await button(/Evidence · 2/).click();
  await button("Revisit").first().click();
  await page.reload();
  await expect(
    page.getByText("Insufficient evidence", { exact: true }),
  ).toBeVisible();
  await button(/Evidence · 2/).click();
  await button("Draft incident handoff").click();
  await expect(page.getByLabel("Handoff note")).toHaveValue(
    /Compare the rollback[\s\S]*Insufficient evidence/,
  );
  await button("Save changes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Open incident").click();
  await page
    .getByRole("link", { name: "Reopen telemetry window" })
    .first()
    .click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
});

test("drag updates the focus, undo restores it and signal search works on mobile", async ({
  page,
}) => {
  await page.goto("/#telemetry");
  const brush = page.locator(".tr-brush");
  const box = await brush.boundingBox();
  if (!box) throw Error("Timeline missing");
  await page.mouse.move(box.x + box.width * 0.4, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + 30, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel("Focus interval")).toHaveValue("custom");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel("Focus interval")).toHaveValue("spike");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Choose signals/ }).click();
  await page.getByLabel("Search signals").fill("db.client.pool.max");
  await page.getByRole("button", { name: "Add Pool limit" }).click();
  await expect(
    page.getByRole("button", { name: /Choose signals · 5/ }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Search signals")).toHaveValue(
    "db.client.pool.max",
  );
  await page.getByRole("button", { name: "Browse device series" }).click();
  await page.getByLabel("Find device series").fill("edge-fra-02");
  await page.getByRole("button", { name: "Focus device", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Device scope" }),
  ).toHaveValue("d/edge-fra-02");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
