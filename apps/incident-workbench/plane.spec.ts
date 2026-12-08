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
  await page.getByRole("button", { name: "Filters", exact: true }).click();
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
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Device scope" }),
  ).toHaveValue("d/edge-fra-02");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("field filters narrow the timeline and a saved view restores them", async ({
  page,
}) => {
  await page.goto("/#telemetry");
  await page.getByRole("button", { name: "Look 2 min earlier" }).click();
  await page.getByText("Filter by field", { exact: true }).click();
  await page.getByLabel("Filter field").selectOption("limit");
  await page
    .getByRole("button", { name: "Include limit 8", exact: true })
    .click();
  await expect(page.getByText("Matching logs", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Connection pool configuration/ }),
  ).toBeVisible();
  await page.getByText("Saved views", { exact: true }).click();
  await page.getByLabel("View name").fill("Pool changes");
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(page.getByText("View saved to this workspace.")).toBeVisible();
  await page.goto("/#telemetry");
  await page.reload();
  await page.getByRole("link", { name: "Pool changes" }).click();
  await page.getByRole("button", { name: "Remove limit = 8" }).click();
  await expect(page.getByText("Matching logs", { exact: true })).toHaveCount(0);
});

test("landscape keeps the navigation compact and supports jumping between the finder and timeline", async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await page.goto("/#telemetry");
    await expect(page.locator(".ip")).toBeVisible();
    await expect(page.locator(".wb-workspace > .wb-sidebar")).not.toBeVisible();
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue(
          "-webkit-text-size-adjust",
        ),
      ),
    ).toBe("100%");
    await page.getByRole("button", { name: /Choose signals/ }).click();
    await expect(page.getByLabel("Search signals")).toBeFocused();
    await expect(page.getByLabel("Search signals")).toBeInViewport();
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    await expect(page.getByLabel("Shared timeline")).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(844);
  } finally {
    await page.close();
  }
});
