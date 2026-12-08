import { expect, type Page, test } from "@playwright/test";

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return { scrollWidth, clientWidth };
  });
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

test("follow the early change, compare signals, pin and reopen evidence in a handoff", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113");
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  await expect(page.getByText(/10,320 series/)).toBeVisible();
  await button("Look 2 min earlier").click();
  await button(/Connection pool configuration/).click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
  await button("Add Pool limit").click();
  await page.getByLabel("Compare peers").check();
  await button("Log changes").click();
  await button("Pin evidence").click();
  await button(/Evidence · 1/).click();
  await page
    .getByLabel("Interpretation", { exact: true })
    .fill("Compare the rollback with queue recovery.");
  await button("Save interpretation").click();
  await expect(page.getByText("Interpretation saved.")).toBeVisible();
  await page.reload();
  await button("Revisit").click();
  await expect(page.getByLabel("Evidence inspector")).toBeVisible();
  await button(/^Timeline$/).click();
  await expect(page.getByLabel("Compare peers")).toBeChecked();
  await button("Log changes").click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
  await button("Compare & test").click();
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
  const includeCheck = page.getByRole("checkbox", {
    name: "Include Insufficient evidence in handoff",
  });
  await includeCheck.uncheck();
  await button("Draft incident handoff").click();
  await expect(page.getByLabel("Handoff note")).not.toHaveValue(
    /Insufficient evidence/,
  );
  await button("Discard draft").click();
  await button("Discard changes").click();
  await includeCheck.check();
  await button("Draft incident handoff").click();
  await expect(page.getByLabel("Handoff note")).toHaveValue(
    /Compare the rollback[\s\S]*Insufficient evidence/,
  );
  await button("Save changes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Update incident").click();
  await page
    .getByRole("link", { name: "Reopen telemetry window" })
    .first()
    .click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
});

test("drag updates the focus, undo restores it and signal search works in a narrow window", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113");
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
    page.getByRole("button", { name: /View timeline · 5/ }),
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
  await expectNoHorizontalOverflow(page);
});

test("field filters narrow the timeline and the investigation URL restores them", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113");
  await page.getByRole("button", { name: "Look 2 min earlier" }).click();
  await page.getByText("Filter by field", { exact: true }).click();
  await page.getByLabel("Filter field").selectOption("limit");
  await page
    .getByRole("button", { name: "Include limit 8", exact: true })
    .click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByText("Matching logs", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Log changes" }).click();
  await expect(
    page.getByRole("button", { name: /Connection pool configuration/ }),
  ).toBeVisible();
  const filtered = page.url();
  await page.goto("/#inbox");
  await page.goto(filtered);
  await page.reload();
  await page.getByRole("button", { name: "Remove limit = 8" }).click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByText("Matching logs", { exact: true })).toHaveCount(0);
});

test("landscape fits the desktop workspace and supports jumping between the finder and timeline", async ({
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
    await page.goto("/#telemetry?incident=INC-1113");
    await expect(page.locator(".ip")).toBeVisible();
    await expect(page.locator(".wb-workspace > .wb-sidebar")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.clientWidth),
    ).toBeGreaterThanOrEqual(1280);
    for (const property of ["text-size-adjust", "-webkit-text-size-adjust"]) {
      if (await page.evaluate((name) => CSS.supports(name, "100%"), property)) {
        await expect(page.locator("html")).toHaveCSS(property, "100%");
      }
    }
    const toggle = page.getByRole("button", { name: "Filters", exact: true });
    await toggle.click();
    const device = page.getByLabel("Device scope");
    const search = page.getByLabel("Find a device");
    await expect(device).toBeVisible();
    const dimensions = (node: Element) => [
      node.getBoundingClientRect().height,
      getComputedStyle(node).fontSize,
    ];
    expect(await device.evaluate(dimensions)).toEqual(
      await search.evaluate(dimensions),
    );
    expect((await device.boundingBox())!.height).toBeCloseTo(
      (await toggle.boundingBox())!.height,
      1,
    );
    await toggle.click();
    await page.getByRole("button", { name: /Choose signals/ }).click();
    await expect(page.getByLabel("Search signals")).toBeFocused();
    await expect(page.getByLabel("Search signals")).toBeInViewport();
    await page.getByRole("button", { name: "Timeline", exact: true }).click();
    await expect(page.getByLabel("Shared timeline")).toBeInViewport();
    await expectNoHorizontalOverflow(page);
  } finally {
    await page.close();
  }
});

test("incident context stays fixed, and a separate fleet pin only reaches a ticket through a draft", async ({
  page,
}) => {
  await page.goto("/#inbox");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: "Request latency spike" })
    .click();
  await expect(page.getByLabel("Investigation context")).toContainText(
    "Incident · INC-1113",
  );
  await expect(
    page.getByRole("button", { name: "Remove Affected canaries" }),
  ).toBeVisible();
  await page.getByText("Data sources", { exact: true }).click();
  await page
    .getByRole("link", { name: "Explore this window separately" })
    .click();
  await expect(page.getByLabel("Investigation context")).toContainText(
    "No linked incident",
  );
  await expect(
    page.getByRole("button", { name: "Remove Affected canaries" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pin readings" }).click();
  await page.getByRole("button", { name: /Evidence · 1/ }).click();
  await page
    .getByLabel("Draft handoff for an existing incident")
    .selectOption("INC-1113");
  await expect(page.getByLabel("Handoff note")).toHaveValue(/#telemetry\?/);
  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByRole("button", { name: "Draft new incident" }).click();
  await expect(page.getByLabel("Description")).toHaveValue(/#telemetry\?/);
  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByRole("link", { name: "Back to fleet explorer" }).click();
  const summary = await page
    .getByText(/^\d+ devices · \d+ metrics/)
    .innerText();
  await page.getByRole("link", { name: "Explore fleet recording" }).click();
  await expect(page.getByLabel("Investigation scope")).toContainText(
    summary.split(" · ")[0]!,
  );
  await expect(page.getByRole("button", { name: "Open incident" })).toHaveCount(
    0,
  );
});

test("Fleet explorer offers a default window and accepts an optional device", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#telemetry");

  await expect(page.getByLabel("Device (optional)")).toHaveValue("");
  await page.getByLabel("Device (optional)").selectOption("edge-fra-02");
  await page.getByRole("link", { name: "Explore submissions" }).click();
  await expect(page.getByLabel("Investigation scope")).toContainText(
    "edge-fra-02",
  );
  await expect(page.getByLabel("Investigation context")).toContainText(
    "No linked incident",
  );
  await page.reload();
  await expect(page.getByLabel("Investigation scope")).toContainText(
    "edge-fra-02",
  );
});

test("returning from an incident restores the filtered inbox", async ({
  page,
}) => {
  await page.goto("/#inbox?status=Open&q=INC-1113");
  const incident = page.getByRole("row").filter({ hasText: "INC-1113" });
  await expect(incident.getByRole("combobox")).toHaveCount(0);
  await expect(incident.getByRole("link")).toHaveAttribute(
    "href",
    /#telemetry\?incident=INC-1113/,
  );
  const owner = await incident
    .getByText("Unassigned", { exact: true })
    .boundingBox();
  if (!owner) throw Error("Missing owner");
  await page.mouse.click(owner.x + owner.width / 2, owner.y + owner.height / 2);
  await page.getByRole("button", { name: "Remove Affected canaries" }).click();
  await page.getByRole("link", { name: "Back to inbox" }).click();
  await expect(page.getByLabel("Search incidents")).toHaveValue("INC-1113");
});

test("fields and actions follow the same workbench control height across screens", async ({
  page,
}) => {
  const measure = async (selector: string) =>
    page.locator(selector).evaluateAll((nodes) =>
      nodes
        .filter((n) => n.checkVisibility())
        .map((n) => ({
          label: n.getAttribute("aria-label") || n.textContent?.slice(0, 40),
          height: Math.round(n.getBoundingClientRect().height),
        })),
    );
  await page.goto("/#inbox");
  const report = page.getByRole("button", { name: "Report incident" });
  await expect(report).toBeVisible();
  const reference = await report.evaluate((n) => ({
    height: Math.round(n.getBoundingClientRect().height),
  }));
  const check = async (selector: string) => {
    const controls = await measure(selector);
    expect(controls.length).toBeGreaterThan(1);
    for (const { label, ...control } of controls)
      expect(control, label).toEqual(reference);
  };
  await check(".iw-tools select,.iw-tools .iw-search,.iw-tools .wb-btn");
  await report.click();
  await check(
    ".iw-dialog input,.iw-dialog select,.iw-dialog .iw-actions button",
  );
  await page.getByRole("button", { name: "Close draft", exact: true }).click();
  await page.goto("/#telemetry");
  await expect(
    page.getByRole("heading", { name: "Fleet explorer" }),
  ).toBeVisible();
  await check(".il input,.il select,.il .wb-btn");
  await page.goto("/#telemetry?incident=INC-1113");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await check(".ip-controls select,.ip-controls .wb-btn,.tr-tools .wb-btn");
});

test("queue counts preserve search and a comparison survives a round trip", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#inbox?status=Open&q=INC-1113&sort=severity");
  await page.getByRole("button", { name: /^All\s*1$/ }).click();
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: "Request latency spike" })
    .click();
  await page.getByRole("button", { name: "Compare & test" }).click();
  const table = page.getByRole("table", { name: "Signal comparison" });
  await expect(table.getByRole("row", { name: /Latency/ })).toContainText(
    "205 ms",
  );
  await expect(table.getByRole("row", { name: /Retries/ })).toContainText("—");
  await page.getByRole("button", { name: "Pin comparison" }).click();
  await expect(page.getByText("Saved to the evidence trail.")).toBeVisible();
  await page.getByRole("button", { name: "Review evidence" }).click();
  await page.goto("/#inbox?q=INC-1113&sort=oldest");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: "Request latency spike" })
    .click();
  await page.getByRole("button", { name: /Evidence ·/ }).click();
  await page.reload();
  const pin = page
    .getByRole("article")
    .filter({ hasText: "Signal comparison · ten-second means" })
    .first();
  await expect(pin).toContainText("Other devices in focus");
  await pin.getByRole("button", { name: "Revisit" }).click();
  await expect(table).toBeVisible();
  await page.getByRole("link", { name: "Back to inbox" }).click();
  await expect(page.getByLabel("Search incidents")).toHaveValue("INC-1113");
  await expect(page.getByLabel("Sort by")).toHaveValue("oldest");
  await expect(page.getByRole("button", { name: /^All\s*1$/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a ticket check does not follow the investigator into a separate fleet window", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113&lens=checks");
  await page.getByRole("button", { name: "Run check" }).first().click();
  await expect(page.getByRole("button", { name: "Pin check" })).toBeVisible();
  await page.getByText("Data sources", { exact: true }).click();
  await page
    .getByRole("link", { name: "Explore this window separately" })
    .click();
  await expect(page.getByLabel("Investigation context")).toContainText(
    "No linked incident",
  );
  await expect(page.getByRole("button", { name: "Run check" })).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Pin check" })).toHaveCount(0);
});

test("an empty device selection explains the gap and can be widened in place", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113&scope=device&device=unknown");
  await expect(page.getByText("No telemetry for this selection")).toBeVisible();
  await page
    .getByRole("button", { name: "Show all devices and versions" })
    .click();
  await expect(page.getByLabel("Shared timeline")).toBeVisible();
  await expect(page.getByLabel("Investigation context")).toContainText(
    "INC-1113",
  );
});

test("a log lead locates its first sample without changing focus", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113&lookback=2");
  const focus = page.locator(".ip-range strong");
  const interval = await focus.innerText();
  await page
    .getByRole("button", { name: /^Connection pool configuration/ })
    .click();
  await page.getByRole("button", { name: "Locate on timeline" }).click();
  await expect(focus).toHaveText(interval);
  await expect(page.getByLabel("Shared timeline")).toContainText(
    "Connection pool configuration",
  );
  await expect(page).toHaveURL(/cursor=\d+/);
});

test("the sequence connects an earlier log to the chart and survives pinning", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#telemetry?incident=INC-1113");
  const sequence = page.getByRole("region", { name: "Event sequence" });
  await expect(sequence).toContainText("before the rise in Latency");
  await sequence.getByRole("button", { name: "View sequence" }).click();
  const focus = await page.locator(".ip-range strong").innerText();
  await sequence
    .getByRole("button", { name: /Connection pool configuration/ })
    .click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
  await expect(page.locator(".ip-range strong")).toHaveText(focus);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await sequence.getByRole("button", { name: "Pin sequence" }).click();
  await page.getByRole("button", { name: "Review evidence" }).click();
  const pin = page
    .getByRole("article")
    .filter({ hasText: "Event sequence" })
    .first();
  await expect(pin).toContainText("Latency rose above baseline");
  await pin.getByRole("button", { name: "Revisit" }).click();
  await page.reload();
  await sequence
    .getByRole("button", { name: /CPU rose above baseline/ })
    .click();
  await expect(page.getByLabel("Shared timeline")).toBeVisible();
  await expect(page).toHaveURL(/cursor=\d+/);
  await expectNoHorizontalOverflow(page);
});

test("a log incident starts with the opening message and allows a metric reference", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1110");
  await page.getByRole("button", { name: "Inspect opening log" }).click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "certificate expired",
  );
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const reference = page.getByLabel("Starting symptom");
  await expect(reference).toHaveValue("");
  await reference.selectOption("CPU");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByText(/CPU has no baseline readings/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Inspect submissions" }),
  ).toBeVisible();
});

test("the incident keeps its opening reading while the cohort and handoff change", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#telemetry?incident=INC-1113");
  const brief = page.getByLabel("Incident summary");
  await expect(brief).toContainText("743 ms");
  await expect(brief).toContainText("8 selected devices");
  await expect(brief).toContainText("442.4 ms");
  const sequence = page.getByRole("region", { name: "Event sequence" });
  await expect(
    sequence.getByText("Incident opened", { exact: true }),
  ).toBeInViewport();
  const peers = await brief
    .getByText(/Latency · \d+ other devices/)
    .innerText();
  const total = 8 + Number(peers.match(/\d+/)?.[0]);
  await page.getByRole("button", { name: "Remove Affected canaries" }).click();
  await expect(brief).toContainText("743 ms");
  await expect(brief).toContainText(total + " selected devices");
  await page.getByRole("button", { name: "Handoff", exact: true }).click();
  await expect(page.getByLabel("Handoff draft", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Shared timeline")).toBeVisible();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await expect(page.getByText(/Opened by Request latency spike/)).toBeVisible();
  await expect(page.getByLabel("Handoff draft", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("a phone fits the same desktop inbox and investigation", async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({
    ...(baseURL ? { baseURL } : {}),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await page.goto("/#inbox");
    await expect(
      page.getByRole("complementary", { name: "Incident preview" }),
    ).toBeVisible();
    await page
      .getByRole("row")
      .filter({ hasText: "INC-1113" })
      .getByRole("link", { name: "Request latency spike" })
      .click();
    await expect(page.getByLabel("Shared timeline")).toBeVisible();
    await expect(page.getByLabel("Event sequence")).toBeVisible();
    expect(
      await page.evaluate(() => window.visualViewport?.scale),
    ).toBeLessThan(1);
    await expectNoHorizontalOverflow(page);
  } finally {
    await page.close();
  }
});
