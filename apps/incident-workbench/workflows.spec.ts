import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("report in free text, hand off to an agent, and resolve via the API", async ({
  page,
  request,
}) => {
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
  await page.getByLabel("All statuses").selectOption("Resolved");
  await page.getByLabel("Search incidents").fill("night shift");
  await expect(page).toHaveURL(/q=night\+shift/);
  await page.reload();
  await ticket.click();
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

test("queue search, removable filters and saved views work together", async ({
  page,
}) => {
  await page.goto("/#inbox");
  await page
    .getByLabel("Search incidents")
    .fill('owner:unassigned -"no such phrase"');
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("All severities").selectOption("Critical");
  await page.getByText("Saved views", { exact: true }).click();
  await page.getByLabel("View name").fill("Critical triage");
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(page.getByText("View saved to this workspace.")).toBeVisible();
  await page.goto("/#inbox");
  await page.reload();
  await page.getByRole("link", { name: "Critical triage" }).click();
  await expect(page.getByLabel("Search incidents")).toHaveValue(
    /owner:unassigned/,
  );
  await page.getByRole("button", { name: "Remove severity filter" }).click();
  await expect(page).not.toHaveURL(/severity=Critical/);
});
