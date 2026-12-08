import { expect, test } from "@playwright/test";
import { checkPipeline, snapshotSha256 } from "./pipeline-check";
import { pipelineExport } from "./pipeline-export";
import type { Snapshot } from "./changes";

test("imported checks keep their scope and become historical when the export changes", async ({
  page,
  request,
}) => {
  const read = async (): Promise<Snapshot> =>
    (await request.get("/api/incidents")).json();
  const before = await read();
  const snapshot = pipelineExport(before.workspace);
  const check = await checkPipeline(
    snapshot,
    {
      snapshotSha256: snapshotSha256(snapshot),
      rules: [{ id: "memory", matches: [] }],
    },
    ["memory"],
    { job: "fleet-replay", revision: "build-84" },
  );
  await page.goto("/#rule/memory?view=pipeline");
  await page.getByLabel("Engineer name").fill("Unsaved report");
  const input = page.getByLabel("Checker result JSON");
  const save = page.getByRole("button", { name: "Import checker results" });
  await input.fill(JSON.stringify(check));
  await save.click();
  await expect(
    page.getByText("Checker results imported. Release reports are unchanged."),
  ).toBeVisible();
  await expect(page.getByLabel("Engineer name")).toHaveValue("Unsaved report");
  await page.reload();
  const lifecycle = page.getByRole("region", { name: "Rule lifecycle" });
  await expect(lifecycle).toContainText("fleet-replay · build-84");
  await expect(
    page.getByText(/Current snapshot · memory/).first(),
  ).toBeVisible();
  await page
    .getByText(/1 of \d+ exported rules/)
    .first()
    .click();
  await expect(
    page.getByText(check.snapshotSha256, { exact: true }).first(),
  ).toBeVisible();
  await page.goto("/#rule/tls?view=pipeline");
  await expect(lifecycle).not.toContainText("fleet-replay");
  const saved = await read();
  expect(saved.workspace.implementations).toEqual(
    before.workspace.implementations,
  );
  const changed = await request.post("/api/incidents", {
    data: {
      revision: saved.revision,
      change: {
        kind: "observe",
        observation: {
          device: "replay-test",
          version: "1",
          signal: { kind: "log", line: "unmatched replay sample" },
        },
      },
    },
  });
  expect(changed.ok()).toBe(true);
  await page.goto("/#rule/memory?view=pipeline");
  await page.reload();
  await expect(lifecycle).toContainText("Older snapshot");
  await input.fill(JSON.stringify(check));
  await save.click();
  await expect(page.getByRole("alert")).toContainText(
    "snapshot fingerprint differs",
  );
});
