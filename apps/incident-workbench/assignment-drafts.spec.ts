import { choose } from "./picker-test";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { Snapshot } from "./changes";

const createdPins: number[] = [];
let previousOwner = "";
test.beforeEach(async ({ request }) => {
  const snapshot: Snapshot = await (await request.get("/api/incidents")).json();
  previousOwner =
    snapshot.workspace.incidents.find((i) => i.id === "INC-1104")?.owner ?? "";
});
test.afterEach(async ({ request }) => {
  for (const id of createdPins.splice(0)) {
    const snapshot: Snapshot = await (
      await request.get("/api/incidents")
    ).json();
    if (snapshot.workspace.pins?.some((p) => p.id === id)) {
      expect(
        (
          await request.post("/api/incidents", {
            data: {
              revision: snapshot.revision,
              change: { kind: "unpin", id },
            },
          })
        ).ok(),
      ).toBe(true);
    }
  }
  const snapshot: Snapshot = await (await request.get("/api/incidents")).json();
  if (
    snapshot.workspace.incidents.find((i) => i.id === "INC-1104")?.owner !==
    previousOwner
  ) {
    expect(
      (
        await request.post("/api/incidents", {
          data: {
            revision: snapshot.revision,
            change: {
              kind: "triage",
              ids: ["INC-1104"],
              patch: { owner: previousOwner },
              note: "",
            },
          },
        })
      ).ok(),
    ).toBe(true);
  }
});

async function pin(
  request: APIRequestContext,
  incident: string,
  title: string,
) {
  const snapshot: Snapshot = await (await request.get("/api/incidents")).json();
  const response = await request.post("/api/incidents", {
    data: {
      revision: snapshot.revision,
      change: {
        kind: "pin",
        finding: {
          incident,
          title,
          body: "Retained evidence for " + title,
          scope: "Fleet comparison",
          filters: {
            ...(incident ? { incident } : { scope: "all" }),
            lens: "timeline",
          },
          revision: snapshot.revision,
        },
      },
    },
  });
  expect(response.ok()).toBe(true);
  createdPins.push(snapshot.revision + 1);
}

test("assignment stages an editable summary and restores it with the assignee after reload", async ({
  page,
  request,
}) => {
  const included = "Draft durability included";
  const excluded = "Draft durability excluded";
  await pin(request, "INC-1104", included);
  await pin(request, "INC-1104", excluded);
  await page.goto("/#telemetry?incident=INC-1104&lens=evidence");
  const include = page.getByRole("checkbox", {
    name: "Include " + excluded,
    exact: true,
  });
  await include.uncheck();
  const article = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: included, exact: true }),
  });
  const interpretation = article.getByLabel("Interpretation", { exact: true });
  await interpretation.fill("Check unaffected devices");
  await page.reload();
  await expect(include).not.toBeChecked();
  await expect(interpretation).toHaveValue("Check unaffected devices");
  await article.getByRole("button", { name: "Save interpretation" }).click();
  await expect(page.getByText("Interpretation saved.")).toBeVisible();

  await choose(page, "Assign INC-1104", "Diagnostics Agent");
  const details = page.getByRole("complementary", { name: "Incident details" });
  const note = details.getByLabel("Activity note");
  const summary = details.getByRole("button", {
    name: "Include investigation summary",
  });
  await note.fill("Please verify recovery.");
  await summary.click();
  const draft = await note.inputValue();
  expect(draft).toMatch(/^Please verify recovery\./);
  expect(draft).toContain("WARN exporter queue full");
  expect(draft).toContain(included);
  expect(draft).toContain("Check unaffected devices");
  expect(draft).not.toContain(excluded);
  await expect(summary).toBeDisabled();
  const edited = draft.replace(
    "Please verify recovery.",
    "Compare the next rollout.",
  );
  await note.fill(edited);
  await details.getByRole("button", { name: "Close incident details" }).click();
  await expect(page.getByLabel("Assign INC-1104")).toHaveText("Unassigned");
  await page.goto("/#telemetry?incident=INC-1113");
  await page.goBack();
  await page.reload();
  await page.getByRole("button", { name: "Incident details" }).click();
  await expect(note).toHaveValue(edited);
  await expect(details.getByLabel("Assignee", { exact: true })).toHaveText(
    "Diagnostics Agent",
  );
  await details.getByRole("button", { name: "Save changes" }).click();
  await expect(
    details.getByRole("button", { name: "Save changes" }),
  ).toBeHidden();
  await details
    .getByRole("button", { name: "Close incident details", exact: true })
    .click();
  await page.reload();
  await expect(page.getByLabel("Assign INC-1104")).toHaveText(
    "Diagnostics Agent",
  );
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const saved = page
    .locator(".iw-history p")
    .filter({ hasText: "Compare the next rollout." });
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText(included);
  await expect(saved).not.toContainText(excluded);
  await page.getByRole("button", { name: "Incident details" }).click();
  await expect(note).toHaveValue("");
  await expect(summary).toHaveCount(0);
});
