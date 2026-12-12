import { expect, test } from "@playwright/test";

test("retry the current example after a database download fails", async ({
  context,
  page,
}) => {
  const asset = /\/pglite-[^/]+\.wasm$/;
  await context.route(asset, (route) => route.abort());
  await page.goto("/#aggregate");
  const retry = page.getByRole("button", { name: "Retry query" });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Error");
  await expect(page.locator("#results")).toHaveAttribute("aria-busy", "false");
  await context.unroute(asset);
  await retry.click();
  await expect(page.getByRole("status")).toHaveText("2 rows");
  await expect(page.getByRole("banner")).not.toContainText("PostgreSQL");
  await expect(page.locator("tbody tr")).toHaveText(["east1n", "west3n"]);
});

test("Next moves keyboard focus to the new example on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/#report");
  await page
    .getByRole("link", { name: /Next example .*Find the tenant bug/ })
    .press("Enter");
  const heading = page.getByRole("heading", { name: "Find the tenant bug" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: "All orders" })).toBeFocused();
});

test("the pager follows the sidebar order and restarts at the first example", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/#dialects");
  const pager = page.getByRole("navigation", { name: "Example navigation" });
  const previous = pager.getByRole("link", { name: /Previous example/ });
  await expect(previous).toHaveAccessibleName(
    "Previous example · Plan and execute",
  );
  await previous.click();
  await expect(page).toHaveURL(/#plan$/);
  await pager
    .getByRole("link", { name: /Next example .*Compare SQL dialects/ })
    .click();
  await pager
    .getByRole("link", { name: /Start again .*Run a typed query/ })
    .click();
  await expect(page).toHaveURL(/#read$/);
  await expect(previous).toHaveCount(0);
  await expect(pager.getByRole("link")).toHaveAccessibleName(
    "Next example · Filter, sort and limit",
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test("inspect the read, source, and tenant examples", async ({ page }) => {
  await page.goto("/");
  const resultRows = page.locator("tbody tr");
  await expect(resultRows).toHaveCount(2);
  await page.getByRole("radio", { name: "0" }).check();
  await expect(page.getByText("The query returned zero rows.")).toBeVisible();
  await page.getByRole("radio", { name: "3" }).check();
  await expect(resultRows).toHaveCount(3);
  const names = await resultRows.allTextContents();
  await page.getByText("Inspect plan", { exact: false }).first().click();
  await expect(page.locator("#metadata")).toContainText("limit");
  await expect(page.locator("#sql")).toContainText("LIMIT");

  await page.locator('nav a[href="#source"]').click();
  await expect(resultRows).toHaveText(names);
  await page.locator("summary").click();
  await expect(page.locator("#sql")).toContainText("VALUES");
  await page
    .getByRole("radio", { name: "PostgreSQL table", exact: true })
    .check();
  await expect(page.locator("#metadata")).toContainText("public.users");
  await expect(resultRows).toHaveText(names);
  await expect(page.locator("#sql")).toContainText('"public"."users"');

  await page.locator('nav a[href="#tenant"]').click();
  await expect(resultRows.first()).toContainText("Mei");
  await page
    .getByRole("radio", { name: "West orders only", exact: true })
    .check();
  await expect(resultRows.first()).toContainText("Ravi");
  await expect(resultRows.last()).toContainText("1n");
  await page.getByRole("radio", { name: "All orders", exact: true }).check();
  await expect(resultRows.first()).toContainText("Mei");
  await expect(resultRows.last()).toContainText("2n");
});

test("long snippets stay inside the mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto("/#source");
  await page.locator("summary").click();
  const sql = page.locator("#sql");
  await expect(sql).toContainText("VALUES");
  const block = page.locator(".code-pane pre");
  await expect(block).toHaveCSS("white-space", "pre");
  expect(
    await block.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await expect(sql).toHaveCSS("white-space", "pre-wrap");
  expect(
    await sql.evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test("inspect a plan before executing it with different limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator('nav a[href="#plan"]').click();

  const code = page.locator("#code");
  const sql = page.locator("#sql");
  const resultRows = page.locator("tbody tr");
  await expect(
    page.getByText("Choose a limit to execute the plan."),
  ).toBeVisible();
  await expect(resultRows).toHaveCount(0);
  await expect(code).toContainText("compute.plan(firstUsers)");
  await expect(page.locator("#metadata")).toContainText("limit");
  await expect(sql).toBeVisible();
  await expect(sql).toContainText(/LIMIT\s+\$\d+/);
  const parameterizedSql = await sql.innerText();

  await page.getByRole("radio", { name: "Limit 1", exact: true }).check();
  await expect(code).toContainText("compute.execute(plan");
  await expect(code).toContainText("limit: 1");
  await expect(resultRows).toHaveCount(1);
  await expect(resultRows.first()).toContainText("Mei");
  await expect(sql).toHaveText(parameterizedSql);

  await page.getByRole("radio", { name: "Limit 3", exact: true }).check();
  await expect(code).toContainText("limit: 3");
  await expect(resultRows).toHaveCount(3);
  await expect(resultRows.last()).toContainText("Ravi");
  await expect(sql).toHaveText(parameterizedSql);

  await page.getByRole("radio", { name: "Plan only", exact: true }).check();
  await expect(
    page.getByText("Choose a limit to execute the plan."),
  ).toBeVisible();
  await expect(resultRows).toHaveCount(0);
  await expect(sql).toHaveText(parameterizedSql);
});

test("count orders by tenant and filter the groups", async ({ page }) => {
  await page.goto("/#aggregate");

  const resultRows = page.locator("tbody tr");
  await expect(resultRows).toHaveText(["east1n", "west3n"]);
  const minimumOrders = page.getByRole("group", { name: "Minimum orders" });
  await minimumOrders.getByRole("radio", { name: "2", exact: true }).check();
  await expect(resultRows).toHaveText(["west3n"]);
  await page.locator("summary").click();
  await expect(page.locator("#sql")).toContainText("GROUP BY");
  await expect(page.locator("#sql")).toContainText("HAVING");
  await expect(page.locator("#metadata")).toContainText("minOrders");

  await minimumOrders.getByRole("radio", { name: "4", exact: true }).check();
  await expect(page.getByText("The query returned zero rows.")).toBeVisible();
});

test("combine and negate directory filters", async ({ page }) => {
  await page.goto("/#source");
  await page
    .getByRole("link", { name: /Next example .*Combine filters/ })
    .click();

  const rows = page.locator("tbody tr");
  const sql = page.locator("#sql");
  await expect(rows).toHaveText(["2Meiwest"]);
  await page.getByText("Inspect plan").click();
  await expect(sql).toContainText(" AND ");
  await expect(sql).toContainText("OPERATOR(pg_catalog.~~)");

  await page.getByRole("radio", { name: "Either", exact: true }).check();
  await expect(rows).toHaveText(["2Meiwest", "8Raviwest"]);
  await expect(sql).toContainText(" OR ");

  await page.getByRole("radio", { name: "Neither", exact: true }).check();
  await expect(rows).toHaveText(["3Anaeast"]);
  await expect(sql).toContainText("NOT");
});

test("calculate full boxes and loose units", async ({ page }) => {
  await page.goto("/#arithmetic");

  const bolts = page.getByRole("row", { name: /^Bolts\b/ }).getByRole("cell");
  await expect(bolts).toHaveText(["Bolts", "7", "1", "3"]);
  await page.getByText("Inspect plan").click();
  await expect(page.locator("#metadata")).toContainText("boxSize");
  const sql = page.locator("#sql");
  await expect(sql).toContainText("OPERATOR(pg_catalog./)");
  await expect(sql).toContainText("OPERATOR(pg_catalog.%)");

  const size = page.getByRole("group", { name: "Units per box" });
  await size.getByRole("radio", { name: "6", exact: true }).check();
  await expect(bolts).toHaveText(["Bolts", "7", "1", "1"]);
  await size.getByRole("radio", { name: "12", exact: true }).check();
  await expect(bolts).toHaveText(["Bolts", "7", "0", "7"]);
});

test("compare distinct customers across tenants", async ({ page }) => {
  await page.goto("/#sets");

  const rows = page.locator("tbody tr");
  const sql = page.locator("#sql");
  await expect(rows).toHaveText(["2", "8"]);
  await page.getByText("Inspect plan").click();
  await expect(sql).toContainText(" UNION ");

  await page.getByRole("radio", { name: "Intersect", exact: true }).check();
  await expect(rows).toHaveText(["2"]);
  await expect(sql).toContainText(" INTERSECT ");

  await page.getByRole("radio", { name: "Except", exact: true }).check();
  await expect(rows).toHaveText(["8"]);
  await expect(sql).toContainText(" EXCEPT ");
});

test("choose an example from the mobile menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /Examples/ });
  await expect(toggle).toHaveAccessibleName("Examples 1 of 17");
  await toggle.press("Enter");
  await page.getByRole("link", { name: "Swap a source" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Swap a source" }),
  ).toBeFocused();
  await expect(toggle).toHaveAccessibleName("Examples 4 of 17");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("follow the introduction from rows to generated SQL", async ({ page }) => {
  await page.goto("/");
  const rows = page.locator("tbody tr");
  await page.locator("#next").click();
  await expect(rows).toHaveText(["Bolts7"]);
  await page.getByRole("radio", { name: "30 units" }).check();
  await expect(rows).toHaveText(["Bolts7", "Nuts12"]);
  await page.locator("#next").click();
  await expect(page.locator("#sql")).toBeVisible();
  await expect(rows.first()).toHaveText("Bolts7");
  await page.getByRole("radio", { name: "Most units" }).check();
  await expect(rows.first()).toHaveText("Washers25");
  await expect(page.locator("#sql")).toContainText("DESC");
});

test("a left join keeps users without orders", async ({ page }) => {
  await page.goto("/#join");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveText(["Mei2n", "Ravi2n"]);
  await page.getByRole("radio", { name: "Left join" }).check();
  await expect(rows).toHaveText(["Ananull", "Mei2n", "Ravi2n"]);
});

test("durations cross midnight and a fallback only fills missing ends", async ({
  page,
}) => {
  await page.goto("/#time");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveText(["Mei2026-03-0123750", "Ana2026-03-028null"]);
  await page.getByRole("radio", { name: "Minutes" }).check();
  await expect(rows.first()).toHaveText("Mei2026-03-012312.5");
  await page.locator("#next").click();
  await expect(rows.first()).toHaveText("Ananull");
  await page.getByRole("radio", { name: "Use 9 a.m." }).check();
  await expect(rows).toHaveText([
    "Ana2026-03-02 09:00:00",
    "Mei2026-03-02 00:02:30",
  ]);
});

test("switch between pairs and independent breakdowns", async ({ page }) => {
  await page.goto("/#breakdowns");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveText([
    "channelnullCounter3n",
    "channelnullWeb1n",
    "shopParknull2n",
    "shopPiernull2n",
  ]);
  await expect(page.locator("#sql")).toContainText("GROUPING SETS");
  await expect(page.locator("figcaption")).toHaveText([
    "Orders by channel",
    "Orders by shop",
  ]);
  await page.getByRole("radio", { name: "Each pair" }).check();
  await expect(rows).toHaveText([
    "ParkCounter2n",
    "PierCounter1n",
    "PierWeb1n",
  ]);
  await expect(page.locator("figcaption")).toHaveText(
    "Orders by shop and channel",
  );
});

test("reuse the same plan and report revenue for a shop with no orders", async ({
  page,
}) => {
  await page.goto("/#prepare");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveText(["Bolts7"]);
  const sql = await page.locator("#sql").innerText();
  await page.getByRole("radio", { name: "15 units" }).check();
  await expect(rows).toHaveText(["Bolts7", "Nuts12"]);
  await expect(page.locator("#sql")).toHaveText(sql);
  await page.locator("#next").click();
  await expect(rows).toHaveText(["2n42"]);
  await page.getByRole("radio", { name: "Hill" }).check();
  await expect(rows).toHaveText(["0n0"]);
});

test("Spark previews the same query without claiming to run it", async ({
  page,
}) => {
  await page.goto("/#dialects");
  const sql = page.locator("#sql");
  await expect(sql).toContainText(/\$\d+/);
  await page.getByRole("radio", { name: "Spark SQL preview" }).check();
  await expect(sql).toContainText(/:\w+/);
  await expect(page.locator("#results")).toContainText(
    "Spark SQL preview only",
  );
  await expect(page.locator("tbody tr")).toHaveCount(0);
});
