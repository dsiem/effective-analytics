import { expect, test } from "@playwright/test";

test("the implementation form fits its card alongside the published rule", async ({
  page,
}) => {
  await page.goto("/#rule/cpu?days=30&view=pipeline");
  const form = page.locator(".wb-card").filter({
    has: page.getByRole("heading", { name: "Record implementation" }),
  });
  await expect(form.getByLabel("Engineer name")).toBeVisible();
  await page.getByText("How to compare results").click();
  for (const width of [1309, 1024, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await form.evaluate((card) => {
        const bounds = card.getBoundingClientRect();
        return [...card.querySelectorAll("input, button")].every((control) => {
          const box = control.getBoundingClientRect();
          return box.left > bounds.left && box.right < bounds.right;
        });
      }),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});

test("workspace details remain available in the collapsed sidebar", async ({
  page,
}) => {
  await page.goto("/#rules");
  const profile = page.getByRole("button", { name: "Sample fleet workspace" });
  await expect(profile).toContainText("Local API");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await profile.hover();
  const details = page.getByRole("dialog", { name: "Sample fleet" });
  await expect(details).toContainText("Local API");
  await expect(details).toContainText("Checks for changes every 5 seconds.");
});

test("the keyboard chart accounts for every report in the selected period", async ({
  page,
}) => {
  await page.goto("/#dashboard");
  const total = page.getByRole("link", { name: /Total incidents/ });
  await page.getByRole("button", { name: "7 days" }).click();
  const week = Number((await total.innerText()).match(/\d+/)?.[0]);
  await page.getByRole("button", { name: "30 days" }).click();
  await expect(page.getByRole("button", { name: "30 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const month = Number((await total.innerText()).match(/\d+/)?.[0]);
  expect(month).toBeGreaterThan(week);
  const chart = page.getByRole("slider", { name: "Inspect Daily incidents" });
  await chart.press("Home");
  let sum = 0;
  for (let i = 0; i < 30; i++) {
    if (i > 0) await chart.press("ArrowRight");
    await expect(chart).toHaveValue(String(i));
    const reading = await chart.getAttribute("aria-valuetext");
    sum += Number(reading?.split(": ").at(-1));
  }
  expect(sum).toBe(month);
});

test("a ranked rule leads to the same incidents by device", async ({
  page,
}) => {
  await page.goto("/#dashboard");
  await page.getByRole("button", { name: "30 days" }).click();
  const cpu = page.getByRole("link", { name: /High CPU utilization/ });
  const count = Number((await cpu.innerText()).match(/\d+/)?.[0]);
  await cpu.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "High CPU utilization" }),
  ).toBeVisible();
  const total = page.getByRole("link", { name: /Total incidents/ });
  expect(Number((await total.innerText()).match(/\d+/)?.[0])).toBe(count);
  await expect(
    page.getByRole("heading", { name: "Incidents by software version" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const device = page.getByRole("link", { name: /edge-/ }).first();
  const [name, n] = (await device.innerText()).split(/\s+/);
  await device.click();
  await expect(page).toHaveURL(/#inbox\?/);
  const filters = new URLSearchParams(new URL(page.url()).hash.split("?")[1]);
  expect(filters.get("days")).toBe("30");
  expect(filters.get("rule")).toBe("cpu");
  expect(filters.get("device")).toBe(name);
  const rows = page.getByRole("table", { name: "Incidents" }).getByRole("row");
  await expect(rows).toHaveCount(Number(n) + 1);
  await expect(rows.filter({ hasText: name ?? "" })).toHaveCount(Number(n));
});

test("parent totals count each restart once and outcomes lead to the matching tickets", async ({
  page,
}) => {
  await page.goto("/#rules");
  await page.getByRole("link", { name: /^App restart/ }).click();
  await page
    .getByRole("navigation", { name: "Rule views" })
    .getByRole("link", { name: "Incidents" })
    .click();
  await page.getByRole("button", { name: "30 days" }).click();
  const number = async (name: RegExp) =>
    Number(
      (await page.getByRole("link", { name }).innerText()).match(/\d+/)?.[0],
    );
  const direct = await number(/^This rule only/);
  const expected = await number(/^Restart after configuration change/);
  const security = await number(/^Restart with security alert/);
  expect(expected).toBeGreaterThan(0);
  expect(await number(/^Total incidents/)).toBe(direct + expected + security);
  await page.getByRole("link", { name: /^This rule only/ }).click();
  await expect(page).toHaveURL(/exactRule=restart/);
  await expect(page.locator("tbody tr")).toHaveCount(direct);
  await page.goBack();
  await page
    .getByRole("link", { name: /^Restart after configuration change/ })
    .click();
  await page.getByRole("link", { name: "Definition", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "App restart", exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("Auto-resolves as Expected behavior"),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Rule views" })
    .getByRole("link", { name: "Incidents" })
    .click();
  expect(await number(/^Total incidents/)).toBe(expected);
  const resolved = await number(/^Expected behavior/);
  expect(resolved).toBeGreaterThan(0);
  await page.getByRole("link", { name: /^Expected behavior/ }).click();
  await expect(page).toHaveURL(/resolution=Expected\+behavior/);
  await expect(page.locator("tbody tr")).toHaveCount(resolved);
});

test("find a rule by condition and keep the reporting period through reload and drilldown", async ({
  page,
}) => {
  await page.goto("/#rules");
  await page.getByRole("button", { name: "7 days" }).click();
  await page.getByLabel("Search rules").fill("CPU above");
  await page.reload();
  await expect(page.getByLabel("Search rules")).toHaveValue("CPU above");
  await page.getByRole("link", { name: /High CPU utilization/ }).click();
  await page
    .getByRole("navigation", { name: "Rule views" })
    .getByRole("link", { name: "Incidents" })
    .click();
  await page.reload();
  await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("link", { name: /Total incidents/ }).click();
  await expect(page).toHaveURL(/days=7/);
  await expect(
    page.getByRole("button", { name: "Remove Last 7 days" }),
  ).toBeVisible();
});

test("clearing an empty rule search keeps the selected status and reporting period", async ({
  page,
}) => {
  await page.goto("/#rules?days=7");
  const pending = page.getByRole("button", { name: /^Awaiting report/ });
  await pending.click();
  const search = page.getByRole("searchbox", { name: "Search rules" });
  await search.fill("no-such-rule-119");
  await expect(
    page.getByRole("heading", { name: "No matching rules" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(pending).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByRole("link", { name: /High CPU utilization/ }),
  ).toBeVisible();
});

test("returning from a rule restores the filtered list across tabs, editing and reload", async ({
  page,
}) => {
  await page.goto("/#rules?days=7");
  const pending = page.getByRole("button", { name: /^Awaiting report/ });
  await pending.click();
  const search = page.getByRole("searchbox", { name: "Search rules" });
  await search.fill("CPU above");
  await page.getByRole("link", { name: /High CPU utilization/ }).click();
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb.getByRole("listitem")).toHaveText([
    "Incidents",
    "Detection rules",
    "High CPU utilization",
  ]);
  await page
    .getByRole("navigation", { name: "Rule views" })
    .getByRole("link", { name: "Discussion" })
    .click();
  await page.reload();
  await page.getByRole("link", { name: "Edit rule", exact: true }).click();
  await expect(breadcrumb.getByRole("listitem")).toHaveText([
    "Incidents",
    "Detection rules",
    "High CPU utilization",
    "Edit",
  ]);
  await breadcrumb
    .getByRole("link", { name: "High CPU utilization", exact: true })
    .click();
  await expect(breadcrumb.getByRole("listitem").last()).toHaveText(
    "High CPU utilization",
  );
  await breadcrumb.getByRole("link", { name: "Detection rules" }).click();
  await expect(search).toHaveValue("CPU above");
  await expect(pending).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByRole("link", { name: /High CPU utilization/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "New rule", exact: true }).click();
  await expect(breadcrumb.getByRole("listitem")).toHaveText([
    "Incidents",
    "Detection rules",
    "New rule",
  ]);
  await breadcrumb.getByRole("link", { name: "Detection rules" }).click();
  await expect(search).toHaveValue("CPU above");
});
