import { expect, test } from "@playwright/test";
import type { Change, Snapshot } from "./changes";

test("external delivery retries leave one ticket with its release and follow-up evidence", async ({
  page,
  request,
}) => {
  const url = "/api/incidents";
  let snapshot: Snapshot = await (await request.get(url)).json();
  async function send(change: Change) {
    const response = await request.post(url, {
      data: { revision: snapshot.revision, change },
    });
    expect(response.ok()).toBe(true);
    snapshot = await response.json();
  }
  const source = {
    pipeline: "restarts-job",
    sourceId: "opening-" + snapshot.revision,
  };
  const detection = {
    ...source,
    jobRevision: "build-81",
    ruleId: "restart",
    familyVersion: 1,
    occurredAt: Date.now(),
    device: "external-" + snapshot.revision,
    version: "2",
    evidence: "Restart reported by the external job",
  };
  for (let i = 0; i < 2; i++) {
    await send({ kind: "detection", detection });
    await send({
      kind: "detectionEvidence",
      ...source,
      updateId: "recovery",
      evidence: "Follow-up confirmed recovery",
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#inbox");
  await page.getByLabel("Search incidents").fill(detection.device);
  const rows = page.getByRole("row").filter({ hasText: detection.device });
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button", { name: /^Preview INC-/ }).click();
  await expect(page.getByText("External detection · family v1")).toBeVisible();
  await expect(page.getByText("build-81", { exact: true })).toBeVisible();
  await expect(page.getByText(source.sourceId, { exact: true })).toBeVisible();
  await expect(
    page.getByText("Follow-up confirmed recovery", { exact: true }),
  ).toHaveCount(1);
});
