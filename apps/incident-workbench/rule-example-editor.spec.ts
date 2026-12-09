import { choose } from "./picker-test";
import { expect, test } from "@playwright/test";
import type { Change, Snapshot } from "./changes";

test("turn an investigation into a rule with frozen openings and sequence context", async ({
  page,
  request,
}) => {
  const read = async (): Promise<Snapshot> =>
    (await request.get("/api/incidents")).json();
  let snapshot = await read();
  const submit = async (change: Change) => {
    const response = await request.post("/api/incidents", {
      data: { revision: snapshot.revision, change },
    });
    expect(response.ok()).toBe(true);
    snapshot = await response.json();
  };
  const device = "example-" + snapshot.revision;
  for (const line of ["configuration changed", "app restarted", "heartbeat"]) {
    await submit({
      kind: "observe",
      observation: {
        device,
        version: "example",
        signal: { kind: "log", line },
      },
    });
  }
  const incident = snapshot.workspace.incidents.find(
    (i) => i.device === device,
  )!.id;
  await submit({
    kind: "conclusion",
    id: incident,
    baseline: 0,
    conclusion: {
      hypothesis: "Configuration preceded the restart",
      supporting: "",
      contrary: "",
      recovery: "",
      questions: "",
    },
  });
  await submit({
    kind: "comment",
    target: { kind: "incident", id: incident },
    actor: "Alex Rivera",
    text: "Check ordering against the device clock.",
  });
  for (const title of ["Keep this finding", "Omit this finding"]) {
    await submit({
      kind: "pin",
      finding: {
        incident,
        title,
        body: "Recorded log",
        scope: device,
        filters: { incident },
        revision: snapshot.revision,
      },
    });
  }
  await page.goto("/#telemetry?incident=" + incident + "&lens=evidence");
  await page.getByRole("button", { name: /^Investigation conclusion/ }).click();
  await page.getByRole("button", { name: "Edit conclusion" }).click();
  await page.getByText("Quote an incident comment").click();
  await page.getByLabel("Choose a comment").click();
  await page
    .getByRole("combobox", { name: "Search comments" })
    .fill("device clock");
  await page.getByRole("option", { name: /device clock/ }).click();
  await page.getByRole("button", { name: "Add to open questions" }).click();
  await expect(page.getByLabel("Open questions")).toHaveValue(
    /device clock[\s\S]*comment=\d+/,
  );
  await page.getByRole("button", { name: "Discard conclusion draft" }).click();
  await page
    .getByRole("button", { name: "Close investigation context" })
    .click();
  await page.getByLabel("Include Omit this finding").uncheck();
  await page.getByText("Draft a detection rule", { exact: true }).click();
  await page.getByText("Include incident comments").click();
  await page
    .getByRole("checkbox", { name: /Alex Rivera · Check ordering/ })
    .check();
  await page.getByRole("button", { name: "Draft new rule" }).click();
  await expect(
    page.getByText(/Configuration preceded the restart/),
  ).toBeVisible();
  await expect(page.getByText("Keep this finding")).toBeVisible();
  await expect(page.getByText("Omit this finding")).toHaveCount(0);
  await page.getByLabel("Rule name (defaults to the first line)").fill(device);
  await page
    .getByLabel("Reference SQL", { exact: true })
    .fill("SELECT id FROM observations WHERE line = 'app restarted'");
  await page.getByLabel("Example name").fill("Restart after configuration");
  await choose(page, "Expected opening for row 1", "Should match");
  await choose(page, "Expected opening for row 2", "Should not match");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(
    page.getByRole("heading", { name: "Investigation examples" }),
  ).toBeVisible();
  await expect(
    page.getByText("Restart after configuration", { exact: false }).first(),
  ).toBeVisible();
  await page.locator(".ir-example > summary").click();
  await page.getByRole("button", { name: "Replay example" }).click();
  await expect(page.getByText("All 2 expectations passed")).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(
    page.getByRole("button", { name: "Show saved review evidence" }),
  ).toBeVisible();
  const example = (await read()).workspace.ruleExamples?.find(
    (e) => e.ruleId === device,
  );
  expect(example?.notes).toMatch(/device clock[\s\S]*comment=\d+/);
  expect(example).toMatchObject({
    incident,
    pins: [{ title: "Keep this finding" }],
    samples: ["configuration changed", "app restarted", "heartbeat"].map(
      (line) => ({ observation: { device, signal: { line } } }),
    ),
    expected: [
      { index: 1, match: true },
      { index: 2, match: false },
    ],
  });

  await page.goto("/#telemetry?incident=" + incident + "&lens=evidence");
  await page.getByText("Draft a detection rule", { exact: true }).click();
  await choose(page, "Add to existing rule", device);
  await expect(page.getByLabel("Reference SQL", { exact: true })).toHaveValue(
    /app restarted/,
  );
  await page.getByLabel("Example name").fill("Investigation context only");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(
    page.getByRole("heading", { name: "Investigation examples" }),
  ).toBeVisible();
  expect(
    (await read()).workspace.ruleExamples?.find(
      (e) => e.name === "Investigation context only",
    ),
  ).toMatchObject({
    incident,
    ruleId: device,
    samples: [],
    expected: [],
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Show saved review evidence" })
    .click();
  await expect(page.getByText("All 2 expectations passed")).toBeVisible();
  await page
    .getByRole("button", { name: "Hide saved review evidence" })
    .click();
  await page
    .locator(".ir-example > summary")
    .filter({ hasText: "Restart after configuration" })
    .click();
  await page.getByRole("button", { name: "Replay example" }).click();
  const comparison = page.getByRole("table", { name: "Opening expectations" });
  await expect(comparison).toContainText("v1", { timeout: 15000 });
  await expect(comparison).toContainText("v2");
  await expect(comparison.getByText("Pass · No match")).toHaveCount(2);
  await expect(comparison).toBeVisible();
});
