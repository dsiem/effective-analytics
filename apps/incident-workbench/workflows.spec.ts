import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("report in free text, hand off to an agent, and resolve via the API", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Report incident" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Description")
    .fill("Screen freezes after login\nOnly on the night shift");
  await dialog.getByLabel("Assignee").selectOption("Diagnostics Agent");
  await dialog.getByRole("button", { name: "Create incident" }).click();
  const ticket = page.getByRole("button", {
    name: "Screen freezes after login",
    exact: true,
  });
  await expect(ticket).toBeVisible();
  await page.reload();
  await ticket.click();
  await page.getByRole("button", { name: "Triage incident" }).click();
  await expect(dialog.getByLabel("Assignee")).toHaveValue("Diagnostics Agent");
  await dialog.getByLabel("Handoff note").fill("Confirmed on two devices");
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
  await expect(dialog.getByRole("alert")).toContainText("workspace changed");
  await expect(dialog.getByLabel("Status")).toHaveValue("Resolved");
  await save.click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: /^Resolved/ }).click();
  await page.getByLabel("Search incidents").fill("night shift");
  await expect(page).toHaveURL(/q=night\+shift/);
  await page.reload();
  await ticket.click();
  await page.getByRole("button", { name: "Triage incident" }).click();
  await expect(dialog).toContainText("Diagnostics Agent verified recovery");
  await expect(dialog).toContainText("Confirmed on two devices");
});

test("group and rank the backlog, then bulk assign and investigate", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Group by").selectOption("rule");
  await expect(
    page.getByRole("rowheader", { name: /High CPU utilization/ }),
  ).toBeVisible();
  await page.getByLabel("Group by").selectOption("status");
  await expect(page.getByRole("rowheader", { name: /Triaged/ })).toBeVisible();
  await page.getByLabel("Group by").selectOption("");
  await page.getByLabel("Sort by").selectOption("severity");
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toContainText("Critical");
  for (const i of [0, 1]) await rows.nth(i).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Triage selected" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Status").selectOption("Investigating");
  await d.getByLabel("Severity").selectOption("High");
  await d.getByLabel("Assignee").selectOption("Sam Patel");
  await d.getByLabel("Handoff note").fill("Batch review 804");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(d).toHaveCount(0);
  await page.reload();
  await page.getByLabel("Search incidents").fill("Batch review 804");
  await expect(rows).toHaveCount(2);
  for (const i of [0, 1])
    for (const text of ["Investigating", "High", "Sam Patel"])
      await expect(rows.nth(i)).toContainText(text);
});

test("create a log rule, submit evidence, inspect the resulting incident and pause detection", async ({
  page,
}) => {
  await page.goto("/#rules");
  await page.getByRole("button", { name: "New rule" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Rule name").fill("Lost session");
  await d.getByLabel("Signal").selectOption("Log");
  await d.getByLabel("Log contains").fill("SESSION_EXPIRED");
  await d.getByRole("button", { name: "Create rule" }).click();
  await expect(d).toHaveCount(0);
  const sample = async () => {
    await page.getByRole("button", { name: "Submit telemetry" }).click();
    await d.getByLabel("Signal").selectOption("Log");
    await d.getByLabel("Log line").fill("session_expired on node 5");
  };
  await sample();
  await expect(d).toContainText("1 matching rule");
  await d.getByRole("button", { name: "Submit telemetry" }).click();
  await page.getByRole("button", { name: /Open INC-/ }).click();
  await expect(d).toContainText("session_expired on node 5");
  await d.getByRole("link", { name: "Lost session" }).click();
  await page.getByRole("button", { name: "Pause rule" }).click();
  await expect(page.getByRole("button", { name: "Enable rule" })).toBeVisible();
  await page.goto("/#rules");
  await sample();
  await expect(d).toContainText("No enabled rules match");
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
  await expect(d.getByLabel("Resolution", { exact: true })).toHaveValue(
    "Expected behavior",
  );
  await d.getByRole("button", { name: "Cancel" }).click();
  await send("security alert");
  await expect(open).toContainText(id);
  await open.click();
  await expect(d.getByLabel("Severity")).toHaveValue("Critical");
  await expect(d.getByLabel("Status")).not.toHaveValue("Resolved");
  await expect(d).toContainText("Expected behavior");
  await d.getByLabel("Status").selectOption("Resolved");
  await d
    .getByLabel("Resolution", { exact: true })
    .selectOption("False positive");
  await d.getByRole("button", { name: "Save changes" }).click();
  await expect(d).toHaveCount(0);
  await page.goto("/#rule/restart");
  await page.getByRole("link", { name: /^False positive/ }).click();
  await page.getByLabel("Search incidents").fill("edge-correlation");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr")).toContainText("False positive");
});

test("author a nested rule and combine a restart, configuration change and CPU reading", async ({
  page,
}) => {
  await page.goto("/#rule/restart-config");
  await page.getByRole("button", { name: "Add subrule" }).click();
  const d = page.getByRole("dialog");
  await expect(d.getByLabel("Parent rule")).toHaveValue("restart-config");
  await d.getByLabel("Rule name").fill("Busy during rollout");
  await d.getByLabel("Severity").selectOption("High");
  await d.getByLabel("Automatic resolution").selectOption("Other");
  await d.getByRole("button", { name: "Create rule" }).click();
  await expect(d).toHaveCount(0);
  await page.goto("/#rules");
  await page.getByRole("button", { name: "Submit telemetry" }).click();
  await d.getByLabel("Device").fill("edge-rollout");
  await d.getByLabel("Signal").selectOption("Log");
  await d
    .getByLabel("Log line")
    .fill("configuration changed and app restarted");
  await d.getByRole("button", { name: "Submit telemetry" }).click();
  await expect(d).toHaveCount(0);
  await page.getByRole("button", { name: "Submit telemetry" }).click();
  await d.getByLabel("Device").fill("edge-rollout");
  await expect(d).toContainText("Busy during rollout");
  await d.getByRole("button", { name: "Submit telemetry" }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Open INC-.*High CPU utilization/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Open INC-.*Busy during rollout/ })
    .click();
  await expect(d.getByLabel("Resolution", { exact: true })).toHaveValue(
    "Other",
  );
  await d.getByRole("link", { name: "Busy during rollout" }).click();
  await page.getByRole("button", { name: "Edit rule" }).click();
  await expect(d.getByLabel("Parent rule")).toBeDisabled();
  await expect(d.getByLabel("Automatic resolution")).toHaveValue("Other");
});

test("inspect the queue, narrow it without losing search, and return to the table", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  const preview = page.getByRole("complementary", { name: "Incident preview" });
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("button", { name: "Request latency spike" })
    .click();
  await expect(preview).toContainText("Request latency spike");
  await expect(preview).toContainText("743 ms");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("button", { name: "Request latency spike" })
    .focus();
  // macOS WebKit uses Option-Tab to include buttons in keyboard navigation.
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  await expect(
    page.getByRole("button", { name: "Triage INC-1113" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("743 ms");
  await page.keyboard.press("Escape");
  await preview.getByRole("button", { name: "Next incident" }).click();
  await expect(preview).toContainText("High CPU utilization");
  await page.getByLabel("Search incidents").fill("edge-ber-04");
  await page.getByRole("button", { name: /^Investigating/ }).click();
  await expect(page.getByLabel("Search incidents")).toHaveValue("edge-ber-04");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("All severities").selectOption("High");
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove High" })).toBeVisible();
  await expect(preview).toContainText("High CPU utilization");
  await page.getByRole("button", { name: "Remove High" }).click();
  await page.getByRole("button", { name: "Incident preview" }).click();
  await expect(preview).toBeHidden();
  await page
    .getByRole("button", { name: "High CPU utilization" })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toContainText("Triage and handoff");
});

test("phone opens a ticket directly and keeps its save action reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto("/");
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
  await dialog.getByLabel("Handoff note").fill("Check the rollout");
  await expect(
    dialog.getByRole("button", { name: "Save changes" }),
  ).toBeInViewport();
  await expect(dialog).toContainText("Add handoff note");
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByLabel("Handoff note")).toHaveValue(
    "Check the rollout",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
