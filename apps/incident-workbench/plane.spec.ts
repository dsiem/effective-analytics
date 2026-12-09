import { choose } from "./picker-test";
import { expect, type Page, test } from "@playwright/test";

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return { scrollWidth, clientWidth };
  });
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

test("follow the early change, compare signals, pin evidence and reopen it from an assignment", async ({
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
    name: "Include Insufficient evidence",
  });
  await includeCheck.uncheck();
  await choose(page, "Assign INC-1113", "Alex Rivera");
  await button("Include investigation summary").click();
  await expect(page.getByLabel("Activity note")).not.toHaveValue(
    /Insufficient evidence/,
  );
  await button("Discard draft").click();
  await button("Discard changes").click();
  await page
    .getByRole("button", { name: "Close incident details", exact: true })
    .click();
  await includeCheck.check();
  await choose(page, "Assign INC-1113", "Alex Rivera");
  await button("Include investigation summary").click();
  const note = await page.getByLabel("Activity note").inputValue();
  expect(note).toContain("Insufficient evidence");
  const original = note.match(
    /Compare the rollback[\s\S]*?(#telemetry\?\S+)/,
  )?.[1];
  expect(original).toBeTruthy();
  await button("Save changes").click();
  await expect(page.getByText("Updated 1 incident.")).toBeVisible();
  await page
    .getByRole("button", { name: "Close incident details", exact: true })
    .click();
  await choose(page, "Assign INC-1113", "Unassigned");
  await expect(page.getByLabel("Assign INC-1113")).toHaveText("Unassigned");
  await button("Incident details").click();
  const details = page.getByRole("complementary", { name: "Incident details" });
  await details.getByText("Activity", { exact: true }).press("Enter");
  await details.locator(`a[href="${original}"]`).click();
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
  const time = page.getByRole("button", { name: "Time windows", exact: true });
  await time.click();
  await expect(page.getByLabel("Focus interval")).toHaveText("Custom interval");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await time.click();
  await expect(page.getByLabel("Focus interval")).toHaveText("Spike");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 720, height: 844 });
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
  await page.getByRole("button", { name: /^Filters(?: \(\d+\))?$/ }).click();
  await expect(page.getByRole("combobox", { name: "Device scope" })).toHaveText(
    "edge-fra-02",
  );
  await expectNoHorizontalOverflow(page);
});

test("field filters narrow the timeline and the investigation URL restores them", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113");
  await page.getByRole("button", { name: "Look 2 min earlier" }).click();
  await page.getByText("Filter by field", { exact: true }).click();
  await choose(page, "Filter field", "limit");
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

test("the desktop workspace supports jumping between the finder and timeline", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#telemetry?incident=INC-1113&logSearch=pool");
  await expect(page.locator(".ip")).toBeVisible();
  await expect(page.locator(".wb-workspace > .wb-sidebar")).toBeVisible();
  const toggle = page.getByRole("button", { name: /^Filters(?: \(\d+\))?$/ });
  const timeline = page.getByLabel("Shared timeline");
  await expect(timeline).toBeVisible();
  const top = await timeline.evaluate(
    (node) => node.getBoundingClientRect().top + scrollY,
  );
  await toggle.press("Enter");
  const panel = page.getByRole("dialog", { name: "Investigation filters" });
  await expect(panel).toBeVisible();
  expect(
    await timeline.evaluate(
      (node) => node.getBoundingClientRect().top + scrollY,
    ),
  ).toBe(top);
  const reset = panel.getByRole("button", { name: "Reset" });
  await expect(reset).toBeDisabled();
  const summary = panel.getByRole("status");
  await expect(summary).toContainText("8 devices");
  const device = panel.getByRole("combobox", { name: "Device scope" });
  await device.click();
  const search = page.getByRole("combobox", { name: "Search devices" });
  await expect(search).toBeFocused();
  await search.fill("unknown device");
  await expect(page.getByText("No matching devices")).toBeVisible();
  await search.press("Escape");
  await expect(device).toHaveText("Affected canaries");
  await expect(panel).toBeVisible();
  await device.click();
  await expect(search).toHaveValue("");
  await search.fill("FRA-02");
  await search.press("Enter");
  await expect(device).toHaveText("edge-fra-02");
  await expect(page).toHaveURL(/device=edge-fra-02/);
  await expect(toggle).toHaveText(/^Filters \(1\)$/);
  await expect(summary).toContainText("1 device ·");
  await reset.click();
  await expect(panel).toBeVisible();
  await expect(summary).toContainText("8 devices");
  await expect(device).toHaveText("Affected canaries");
  await expect(page).toHaveURL(/logSearch=pool/);
  await expect(page).not.toHaveURL(/device=edge-fra-02/);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  const time = page.getByRole("button", { name: "Time windows", exact: true });
  await time.press("Enter");
  const windows = page.getByRole("dialog", { name: "Time windows" });
  await expect(windows.getByLabel("Baseline end")).toBeVisible();
  await windows.getByLabel("Baseline end").scrollIntoViewIfNeeded();
  await expect(windows.getByLabel("Baseline end")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(windows).toBeHidden();
  await expect(time).toBeFocused();
  await toggle.click();
  await panel.getByRole("button", { name: "Close filters" }).click();
  await expect(panel).toBeHidden();
  await toggle.click();
  await expect(panel).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByText("Operations", { exact: true })
    .click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: /Choose signals/ }).click();
  await expect(page.getByLabel("Search signals")).toBeFocused();
  await expect(page.getByLabel("Search signals")).toBeInViewport();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByLabel("Shared timeline")).toBeInViewport();
  await expectNoHorizontalOverflow(page);
});

test("time windows and applied filters reset independently", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#telemetry?incident=INC-1113&scope=affected&lookback=2");
  const applied = page.getByRole("group", { name: "Applied filters" });
  await expect(applied.getByRole("button")).toHaveCount(2);
  const time = page.getByRole("button", { name: "Time windows", exact: true });
  const panel = page.getByRole("dialog", { name: "Time windows" });
  const caption = page.locator(".ip-window-readout");
  const original = await caption.innerText();
  await time.click();
  await choose(page, "Focus interval", "Onset");
  await expect(caption).not.toHaveText(original);
  const onset = await caption.innerText();
  await expect(applied.getByRole("button")).toHaveCount(2);
  await page.keyboard.press("Escape");

  const filters = page.getByRole("button", { name: /^Filters/ });
  await filters.click();
  await page
    .getByRole("dialog", { name: "Investigation filters" })
    .getByRole("button", { name: "Reset", exact: true })
    .click();
  await expect(applied).toHaveCount(0);
  await expect(caption).toHaveText(onset);
  await choose(page, "Device scope", "edge-fra-02");
  await page.keyboard.press("Escape");

  await time.click();
  await panel.getByRole("button", { name: "Reset windows" }).click();
  await expect(caption).toHaveText(original);
  await expect(
    applied.getByRole("button", { name: "Remove edge-fra-02" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  const peers = await page
    .getByRole("checkbox", { name: "Compare peers" })
    .boundingBox();
  const signals = await page
    .getByRole("button", { name: /^Choose signals/ })
    .boundingBox();
  expect(peers?.x).toBeLessThan(signals?.x ?? 0);
});

test("standalone telemetry links open the inbox and ticket investigations retain their data sources", async ({
  page,
}) => {
  for (const hash of [
    "#telemetry",
    "#telemetry?start=1",
    "#telemetry?scope=all",
  ]) {
    await page.goto("/" + hash);
    await expect(page.getByRole("table", { name: "Incidents" })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Fleet explorer" })).toHaveCount(
    0,
  );
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: /Investigate/ })
    .click();
  const investigation = page.url();
  await expect(
    page.getByRole("heading", { name: "Request latency spike" }),
  ).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Applied filters" }),
  ).toHaveCount(0);
  await page.getByText("Data sources", { exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Explore this window separately" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Submitted observations" }).click();
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb.getByRole("listitem")).toHaveText([
    "Incidents",
    "Inbox",
    "INC-1113",
    "Submitted observations",
  ]);
  await breadcrumb.getByRole("link", { name: "INC-1113" }).click();
  await expect(page).toHaveURL(investigation);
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
  await expect(page).toHaveURL(/#inbox/);
  await incident.getByRole("link", { name: /Investigate/ }).click();
  const filters = page.getByRole("button", { name: /^Filters/ });
  await filters.click();
  await choose(page, "Device scope", "All devices");
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Inbox", exact: true })
    .click();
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
  await check(
    ".iw-tools button.wb-input,.iw-tools .iw-search,.iw-tools .wb-btn",
  );
  await report.click();
  await check(
    ".iw-dialog input,.iw-dialog button.wb-input,.iw-dialog .iw-actions button",
  );
  await page.getByRole("button", { name: "Close draft", exact: true }).click();
  await page.goto("/#telemetry?incident=INC-1113");
  await page.getByRole("button", { name: /^Filters(?: \(\d+\))?$/ }).click();
  await check(
    ".iw-filters button.wb-input,.ip-controls .wb-btn:not(.wb-btn-small),.tr-tools .wb-btn",
  );
});

test("queue counts preserve search and a comparison survives a round trip", async ({
  page,
}) => {
  await page.goto("/#inbox?status=Open&q=INC-1113&sort=severity");
  await page.getByRole("button", { name: /^All\s*1$/ }).click();
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: /Investigate/ })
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
    .getByRole("link", { name: /Investigate/ })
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
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Inbox", exact: true })
    .click();
  await expect(page.getByLabel("Search incidents")).toHaveValue("INC-1113");
  await expect(page.getByLabel("Sort by")).toHaveText("Oldest first");
  await expect(page.getByRole("button", { name: /^All\s*1$/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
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
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }),
  ).toContainText("INC-1113");
});

test("a log lead locates its first sample without changing focus", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113&lookback=2");
  const focus = page.locator(".ip-window-readout");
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
  await page.goto("/#telemetry?incident=INC-1113");
  const sequence = page.getByRole("region", { name: "Event sequence" });
  await expect(sequence).toContainText("before the rise in Latency");
  await sequence.getByRole("button", { name: "View sequence" }).click();
  const focus = await page.locator(".ip-window-readout").innerText();
  await sequence
    .getByRole("button", { name: /Connection pool configuration/ })
    .click();
  await expect(page.getByLabel("Evidence inspector")).toContainText(
    "previous=32 limit=8",
  );
  await expect(page.locator(".ip-window-readout")).toHaveText(focus);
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
  await page.getByRole("button", { name: /^Filters(?: \(\d+\))?$/ }).click();
  const reference = page.getByLabel("Starting symptom");
  await expect(reference).toHaveText("Incident opening");
  await choose(page, "Starting symptom", "CPU");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByText(/CPU has no baseline readings/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Inspect submissions" }),
  ).toBeVisible();
});

test("the incident keeps its opening reading while the cohort and view change", async ({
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
  const filters = page.getByRole("button", { name: /^Filters/ });
  await filters.click();
  await choose(page, "Device scope", "All devices");
  await page.keyboard.press("Escape");
  await expect(brief).toContainText("743 ms");
  await expect(brief).toContainText(total + " selected devices");
  await expect(page.getByLabel("Shared timeline")).toBeVisible();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await expect(page.getByText(/Opened by Request latency spike/)).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("the desktop inbox opens an investigation with its timeline and sequence", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#inbox");
  await expect(
    page.getByRole("complementary", { name: "Incident details" }),
  ).toBeVisible();
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: /Investigate/ })
    .click();
  await expect(page.getByLabel("Shared timeline")).toBeVisible();
  await expect(page.getByLabel("Event sequence")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
