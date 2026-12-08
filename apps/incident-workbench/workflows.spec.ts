import { choose } from "./picker-test";
import { expect, test, type Page } from "@playwright/test";
import type { Snapshot } from "./changes";

async function publish(page: Page) {
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByLabel("Reviewer name")).toBeHidden();
  await page.getByText("Review decision", { exact: true }).click();
  await page.getByLabel("Reviewer name").fill("Sam Patel");
  await page.getByRole("button", { name: "Approve and publish" }).click();
  await expect(
    page.getByText("Rule family published.", { exact: true }),
  ).toBeVisible();
}

test("report in free text, assign to an agent, and resolve via the API", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#inbox");
  await page.getByRole("button", { name: "Report incident" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Description")
    .fill("Screen freezes after login\nOnly on the night shift");
  await dialog.getByLabel("Assignee", { exact: true }).click();
  await page.getByRole("option", { name: "Diagnostics Agent" }).click();
  await dialog.getByRole("button", { name: "Create incident" }).click();
  const ticket = page.getByRole("table").getByRole("link", {
    name: "Screen freezes after login",
    exact: true,
  });
  await expect(ticket).toBeVisible();
  await page.reload();
  await page
    .getByRole("row")
    .filter({ hasText: "Screen freezes after login" })
    .getByRole("button", { name: /^Preview INC-/ })
    .click();
  await page.getByRole("button", { name: "Triage incident" }).click();
  await expect(dialog.getByLabel("Assignee", { exact: true })).toHaveText(
    "Diagnostics Agent",
  );
  await dialog.getByLabel("Activity note").fill("Confirmed on two devices");
  const url = "/api/incidents";
  const { workspace, revision }: Snapshot = await (
    await request.get(url)
  ).json();
  const id = workspace.incidents.find(
    (i) =>
      i.title === "Screen freezes after login" &&
      i.owner === "Diagnostics Agent",
  )?.id;
  expect(id).toBeTruthy();
  const data = {
    revision,
    change: {
      kind: "triage",
      ids: [id],
      patch: { status: "Resolved" },
      note: "Diagnostics Agent verified recovery",
    },
  };
  expect((await request.post(url, { data })).ok()).toBe(true);
  expect((await request.post(url, { data })).status()).toBe(409);
  const save = dialog.getByRole("button", { name: "Save changes" });
  await save.click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "workspace changed" }),
  ).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Use draft with current incident" })
    .click();
  await expect(dialog.getByLabel("Status")).toHaveText("Resolved");
  await save.click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: /^Resolved/ }).click();
  await page.getByLabel("Search incidents").fill("night shift");
  await expect(page).toHaveURL(/q=night\+shift/);
  await page.reload();
  await page
    .getByRole("row")
    .filter({ hasText: "Screen freezes after login" })
    .getByRole("button", { name: /^Preview INC-/ })
    .click();
  await page.getByRole("button", { name: "Triage incident" }).click();
  await expect(dialog).toContainText("Diagnostics Agent verified recovery");
  await expect(dialog).toContainText("Confirmed on two devices");
});

test("group and rank the backlog, then bulk assign and investigate", async ({
  page,
}) => {
  await page.goto("/#inbox");
  await choose(page, "Group by", "Group by rule");
  await expect(
    page.getByRole("rowheader", { name: /High CPU utilization/ }),
  ).toBeVisible();
  await choose(page, "Group by", "Group by status");
  await expect(page.getByRole("rowheader", { name: /Triaged/ })).toBeVisible();
  await choose(page, "Group by", "No grouping");
  await choose(page, "Sort by", "Severity first");
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toContainText("Critical");
  for (const i of [0, 1]) await rows.nth(i).getByRole("checkbox").check();
  await choose(page, "Sort by", "Oldest first");
  await expect(page.locator(".iw-bulk")).toContainText("2 selected");
  await choose(page, "Group by", "Group by status");
  await expect(page.locator(".iw-bulk")).toContainText("2 selected");
  await page.getByRole("button", { name: "Triage selected" }).click();
  const d = page.getByRole("dialog");
  await choose(page, "Status", "Investigating");
  await choose(page, "Severity", "High");
  await expect(d.getByLabel("Assignee", { exact: true })).toHaveText(
    "Keep current",
  );
  await d.getByLabel("Assignee", { exact: true }).click();
  await page.getByRole("option", { name: "Sam Patel" }).click();
  await expect(
    d.getByRole("button", { name: "Include investigation summary" }),
  ).toHaveCount(0);
  await d.getByLabel("Activity note").fill("Batch review 804");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(d).toHaveCount(0);
  await page.reload();
  await page.getByLabel("Search incidents").fill("Batch review 804");
  await choose(page, "Group by", "No grouping");
  await expect(rows).toHaveCount(2);
  for (const i of [0, 1]) {
    for (const text of ["Investigating", "High"])
      await expect(rows.nth(i)).toContainText(text);
    await expect(rows.nth(i)).toContainText("Sam Patel");
  }
});

test("publish a reference, report an external implementation and keep detection separate", async ({
  page,
}) => {
  await page.goto("/#rules");
  await page.getByRole("link", { name: "New rule" }).click();
  const d = page.getByRole("dialog");
  const form = page.locator(".iw-rule-editor");
  await form.getByLabel("Rule name").fill("Lost session");
  await expect(form.getByRole("button", { name: "Save draft" })).toBeDisabled();
  const description =
    "A device logs SESSION_EXPIRED anywhere in the line, ignoring case.";
  await form.getByLabel("Description").fill(description);
  await expect(form.getByLabel("Configure pipeline")).toHaveCount(0);
  await form.getByRole("button", { name: "Save draft" }).click();
  await expect(d).toHaveCount(0);
  const sample = async () => {
    await page.getByRole("button", { name: "Submit telemetry" }).click();
    await d.getByLabel("Signal").selectOption("Log");
    await d.getByLabel("Log line").fill("session_expired on node 5");
  };
  await page.getByRole("link", { name: "All rules", exact: true }).click();
  await sample();
  await expect(d).toContainText("No enabled demo rules");
  await d.getByRole("button", { name: "Submit telemetry" }).click();
  await expect(d).toHaveCount(0);
  await page.reload();
  await page.getByRole("link", { name: /^Lost session/ }).click();
  const edit = page.getByRole("link", { name: "Edit rule" });
  const save = form.getByRole("button", { name: "Save draft" });
  await edit.click();
  await expect(form.getByLabel("Description")).toHaveValue(description);
  const sql =
    "SELECT id FROM observations\nWHERE strpos(lower(line), 'session_expired') > 0";
  await form.getByLabel("Reference SQL").fill(sql);
  await save.click();
  await page.getByRole("button", { name: "Find instances" }).click();
  const results = page.getByRole("region", {
    name: "Results for Lost session",
  });
  await expect(results).toContainText("Reference matches (1)", {
    timeout: 15000,
  });
  await expect(results).toContainText("session_expired on node 5");
  await page.goto("/#rule/lost-session?view=review");
  await page.getByRole("button", { name: "Submit for review" }).click();
  await page.getByText("Review decision", { exact: true }).click();
  await page.getByLabel("Reviewer name").fill("Alex");
  await page.getByLabel("Review note").fill("Clarify the opening observation.");
  await page.getByRole("button", { name: "Request changes" }).click();
  await expect(page.getByText(/Changes requested · Alex/)).toBeVisible();
  await edit.click();
  await form
    .getByLabel("Description")
    .fill(description + " Count each line once.");
  await save.click();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Compare v2 with v3" }).click();
  await expect(results).toContainText(
    "Reference SQL · 0 added · 0 removed · 1 unchanged",
    { timeout: 15000 },
  );
  await results.getByText("Definition changes (1)").click();
  await expect(
    results.getByText(/Latest.*Count each line once/s).first(),
  ).toBeVisible();
  await publish(page);
  await page.getByRole("link", { name: "Pipeline", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download test snapshot" }).click();
  const stream = await (await download).createReadStream();
  let json = "";
  for await (const chunk of stream) json += String(chunk);
  expect(JSON.parse(json).rules).toContainEqual(
    expect.objectContaining({
      id: "lost-session",
      familyVersion: 3,
      referenceSql: sql,
    }),
  );
  const mark = page.getByRole("button", { name: "Mark v3 implemented" });
  const lifecycle = page.getByRole("region", { name: "Rule lifecycle" });
  await expect(lifecycle).toContainText("Published v3");
  await expect(lifecycle).toContainText("Awaiting report");
  await expect(lifecycle).toContainText("Unknown for v3");
  await expect(mark).toBeDisabled();
  await page.getByLabel("Engineer name").fill("Morgan");
  await page.getByLabel("Pipeline or job").fill("shared-session-job");
  await page.getByLabel("Deployed revision").fill("build-41");
  await page.getByLabel("Test evidence").fill("https://example.org/run/41");
  await mark.click();
  await expect(page.getByText("Implementation recorded.")).toBeVisible();
  await page.reload();
  await expect(lifecycle).toContainText("Reported v3");
  await expect(lifecycle).toContainText("Evidence supplied for v3");
  await expect(lifecycle).toContainText("Unknown for v3");
  await expect(
    page.getByRole("link", { name: "https://example.org/run/41" }),
  ).toHaveAttribute("href", "https://example.org/run/41");
  await edit.click();
  await form.getByLabel("Description").fill("A newer definition.");
  await save.click();
  await page.getByRole("link", { name: "Pipeline", exact: true }).click();
  await expect(page.getByText(/The latest draft is v4/)).toBeVisible();
  await expect(lifecycle).toContainText("Draft v4");
  await expect(lifecycle).toContainText("Published v3");
  await expect(
    page.getByRole("button", { name: "Update report" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await publish(page);
  await page.goto("/#rules");
  await page.getByRole("button", { name: /Awaiting report/ }).click();
  const row = page.getByRole("link", { name: /Lost session/ });
  await expect(row).toContainText("Reported v3");
  await expect(row).toContainText("v4 pending");
  await expect(row).toContainText("Unknown for v4");
  await expect(row).toContainText("Evidence supplied for v3");
  await row.click();
  await expect(
    page.getByRole("button", { name: "Mark v4 implemented" }),
  ).toBeVisible();
  await page.getByLabel("Engineer name").fill("Morgan");
  await page.getByText("Withdraw last report").click();
  await page.getByRole("button", { name: "Withdraw v3 report" }).click();
  await expect(page.getByText("v3 withdrawn")).toBeVisible();
  await expect(lifecycle).toContainText("Awaiting report");
  await expect(lifecycle).not.toContainText("Evidence supplied for v3");
  await expect(page.getByText("v3 · build-41")).toBeVisible();
  await page.goto("/#rules");
  await sample();
  await expect(d).toContainText("No enabled demo rules");
});

test("late context reclassifies one restart, reopens it and preserves the resolution history", async ({
  page,
}) => {
  await page.goto("/#rules");
  const d = page.getByRole("dialog");
  async function send(line: string) {
    await page.getByRole("button", { name: "Submit telemetry" }).click();
    await d.getByLabel("Device").fill("edge-correlation");
    await d.getByLabel("Signal").selectOption("Log");
    await d.getByLabel("Log line").fill(line);
    await d.getByRole("button", { name: "Submit telemetry" }).click();
    await expect(d).toHaveCount(0);
  }
  await send("app restarted");
  const open = page.getByRole("button", { name: /Open INC-/ });
  const id = (await open.innerText()).split(" · ")[0]!;
  await send("configuration changed");
  await expect(open).toContainText(id);
  await open.click();
  await expect(d.getByLabel("Resolution", { exact: true })).toHaveText(
    "Expected behavior",
  );
  await d.getByRole("button", { name: "Close draft", exact: true }).click();
  await send("security alert");
  await expect(open).toContainText(id);
  await open.click();
  await expect(d.getByLabel("Severity")).toHaveText("Critical");
  await expect(d.getByLabel("Status")).not.toHaveText("Resolved");
  await expect(d).toContainText("Expected behavior");
  await choose(page, "Status", "Resolved");
  await choose(page, "Resolution", "False positive");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(d).toHaveCount(0);
  await page.goto("/#rule/restart?view=incidents");
  await page.getByRole("link", { name: /^False positive/ }).click();
  await page.getByLabel("Search incidents").fill("edge-correlation");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr")).toContainText("False positive");
});

test("author a nested rule and combine a restart, configuration change and CPU reading", async ({
  page,
}) => {
  await page.goto("/#rule/restart-config");
  await page.getByRole("link", { name: "Add subrule" }).click();
  const d = page.locator(".iw-rule-editor");
  await expect(d.getByLabel("Parent rule")).toHaveValue("restart-config");
  await d.getByLabel("Rule name").fill("Busy during rollout");
  await d
    .getByLabel("Description")
    .fill(
      "A restart has both a configuration change and CPU above 90% on the same device within ten minutes either side of the restart.",
    );
  await d.getByLabel("Reference SQL").fill(`SELECT r.id FROM observations r
    WHERE strpos(lower(r.line), 'app restarted') > 0
      AND EXISTS (SELECT 1 FROM observations c WHERE c.device = r.device
        AND abs(c.at_ms - r.at_ms) <= 600000 AND strpos(lower(c.line), 'configuration changed') > 0)
      AND EXISTS (SELECT 1 FROM observations m WHERE m.device = r.device
        AND abs(m.at_ms - r.at_ms) <= 600000 AND m.metric = 'CPU' AND m.value > 90)`);

  await d.getByLabel("Severity").selectOption("High");
  await d.getByLabel("Automatic resolution").selectOption("Other");
  await d.getByRole("button", { name: "Save draft" }).click();
  await expect(d).toHaveCount(0);
  await page.getByRole("link", { name: "Review", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await publish(page);
  await page.goto("/#rules");
  await page.getByRole("button", { name: "Submit telemetry" }).click();
  await dialog.getByLabel("Device").fill("edge-rollout");
  await dialog.getByLabel("Signal").selectOption("Log");
  await dialog
    .getByLabel("Log line")
    .fill("configuration changed and app restarted");
  await dialog.getByRole("button", { name: "Submit telemetry" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Submit telemetry" }).click();
  await dialog.getByLabel("Device").fill("edge-rollout");
  await expect(dialog).not.toContainText("Busy during rollout");
  await dialog.getByRole("button", { name: "Submit telemetry" }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto("/#rule/busy-during-rollout");
  await page.getByRole("button", { name: "Find instances" }).click();
  await expect(
    page.getByRole("region", { name: "Results for Busy during rollout" }),
  ).toContainText("edge-rollout", { timeout: 15000 });
  await page.getByRole("link", { name: "Edit rule" }).click();
  await expect(
    d.getByText("Parent rule · Restart after configuration change"),
  ).toBeVisible();
  await expect(d.getByLabel("Automatic resolution")).toHaveValue("Other");
});

test("hover keeps the preview stripe visible in the wide inbox", async ({
  page,
}) => {
  await page.setViewportSize({ width: 2100, height: 900 });
  await page.goto("/#inbox");
  const row = page.getByRole("row").filter({
    has: page.getByRole("button", { name: /^Preview INC-/, pressed: true }),
  });
  await row.scrollIntoViewIfNeeded();
  const { x, y } = await row.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top + rect.height / 2),
    };
  });
  const strip = (offset: number) =>
    page.screenshot({ clip: { x: x + offset, y, width: 1, height: 8 } });
  const stripe = await strip(1);
  expect(stripe).not.toEqual(await strip(8));
  await row.getByRole("link").hover();
  expect(await strip(1)).toEqual(stripe);
});

test("inspect the queue, narrow it without losing search, and return to the table", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/#inbox");
  const preview = page.getByRole("complementary", { name: "Incident preview" });
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("button", { name: "Preview INC-1113" })
    .click();
  await expect(preview).toContainText("Request latency spike");
  await expect(preview).toContainText("743 ms");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link", { name: "Request latency spike" })
    .focus();
  // macOS WebKit uses Option-Tab to include buttons in keyboard navigation.
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  await expect(
    page.getByRole("button", { name: "Preview INC-1113" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await preview.getByRole("button", { name: "Triage incident" }).click();
  await expect(page.getByRole("dialog")).toContainText("743 ms");
  await page.keyboard.press("Escape");
  const queue = await page.locator("tbody .iw-id").allTextContents();
  const next = queue[queue.indexOf("INC-1113") + 1];
  if (!next) throw Error("Expected another incident in the queue");
  await preview.getByRole("button", { name: "Next incident" }).click();
  await expect(preview.getByText(next, { exact: true })).toBeVisible();
  await page.getByLabel("Search incidents").fill("edge-ber-04");
  await page.getByRole("button", { name: /^Investigating/ }).click();
  await expect(page.getByLabel("Search incidents")).toHaveValue("edge-ber-04");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await choose(page, "All severities", "High");
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove High" })).toBeVisible();
  await expect(preview).toContainText("High CPU utilization");
  await page.getByRole("button", { name: "Remove High" }).click();
  await page.getByRole("button", { name: "Incident preview" }).click();
  await expect(preview).toBeHidden();
  await page
    .getByRole("row")
    .filter({ hasText: "High CPU utilization" })
    .getByRole("button", { name: /^Triage INC-/ })
    .first()
    .click();
  await expect(
    page.getByRole("dialog").getByLabel("Activity note"),
  ).toBeVisible();
});

test("a narrow window supports quick triage and keeps its save action reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 700 });
  await page.goto("/#inbox");
  await expect(
    page.getByRole("complementary", { name: "Incident preview" }),
  ).toBeHidden();
  await page.getByRole("row").nth(1).getByRole("button").click();
  const dialog = page.getByRole("dialog");
  const investigate = dialog.getByRole("link", {
    name: "Investigate telemetry",
  });
  await expect(investigate).toHaveCSS("text-decoration-line", "none");
  const reported = dialog.getByText(/^Reported /);
  expect(
    await investigate.evaluate((el) => el.getBoundingClientRect().top),
  ).toBeGreaterThan(
    await reported.evaluate((el) => el.getBoundingClientRect().bottom),
  );
  await dialog.getByLabel("Activity note").fill("Check the rollout");
  await expect(
    dialog.getByRole("button", { name: "Save changes" }),
  ).toBeInViewport();
  await expect(dialog).toContainText("Add activity note");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("row").nth(1).getByRole("button").click();
  await expect(dialog.getByLabel("Activity note")).toHaveValue(
    "Check the rollout",
  );
  await dialog.getByRole("button", { name: "Discard draft" }).click();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("a description alone names a draft without starting detection", async ({
  page,
}) => {
  await page.goto("/#rules");
  await page.getByRole("link", { name: "New rule" }).click();
  const dialog = page.locator(".iw-rule-editor");
  await dialog
    .getByLabel("Description")
    .fill("Repeated reconnects\nA device reconnects twice in one minute.");
  await dialog.getByRole("button", { name: "Save draft" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Repeated reconnects" }),
  ).toBeVisible();
  await expect(page.getByText(/No handoff/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Find instances" }),
  ).toHaveCount(0);
});

test("test unsaved SQL, keep it across navigation and discard without versioning", async ({
  page,
  request,
}) => {
  await page.goto("/#rule/cpu");
  const revision = async () =>
    ((await (await request.get("/api/incidents")).json()) as Snapshot).revision;
  const before = await revision();
  const edit = page.getByRole("link", { name: "Edit rule" });
  await edit.focus();
  await edit.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const sql = page.getByLabel("Reference SQL", { exact: true });
  await sql.fill("SELECT id FROM observations WHERE false");
  await page.getByRole("button", { name: "Test draft" }).click();
  await expect(page.getByText(/0 missing · [1-9]\d* extra/)).toBeVisible({
    timeout: 15000,
  });
  const extra = page.getByRole("list", {
    name: "Extra in local demo observations",
  });
  await extra.focus();
  await extra.press("End");
  await expect
    .poll(() =>
      extra.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
    )
    .toBeLessThan(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByLabel("Description", { exact: true }).fill("Changed draft");
  await expect(page.getByRole("region", { name: /Results for/ })).toHaveCount(
    0,
  );
  await page.goBack();
  await edit.click();
  await expect(sql).toHaveValue("SELECT id FROM observations WHERE false");
  await page.getByRole("button", { name: "Cancel" }).click();
  await edit.click();
  await expect(sql).not.toHaveValue("SELECT id FROM observations WHERE false");
  expect(await revision()).toBe(before);
});
