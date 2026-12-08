import { expect, test, type APIRequestContext } from "@playwright/test";
import type { Snapshot } from "./changes";

const createdPins: number[] = [];
let previousOwner = "";
test.beforeEach(async ({ request }) => {
  const snapshot: Snapshot = await (await request.get("/api/incidents")).json();
  previousOwner =
    snapshot.workspace.incidents.find((i) => i.id === "INC-1113")?.owner ?? "";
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
    snapshot.workspace.incidents.find((i) => i.id === "INC-1113")?.owner !==
    previousOwner
  ) {
    expect(
      (
        await request.post("/api/incidents", {
          data: {
            revision: snapshot.revision,
            change: {
              kind: "triage",
              ids: ["INC-1113"],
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

test("handoff exclusions, pin interpretation and triage edits survive reload and navigation independently", async ({
  page,
  request,
}) => {
  const included = "Draft durability included";
  const excluded = "Draft durability excluded";
  await pin(request, "INC-1113", included);
  await pin(request, "INC-1113", excluded);
  const target = "/#telemetry?incident=INC-1113&lens=evidence";
  await page.goto(target);
  const include = page.getByRole("checkbox", {
    name: "Include " + excluded + " in handoff",
    exact: true,
  });
  await include.uncheck();
  const article = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: included, exact: true }),
  });
  await article
    .getByLabel("Interpretation", { exact: true })
    .fill("Unsaved pin interpretation");
  await page
    .getByLabel("Interpretation and next steps", { exact: true })
    .fill("Check the unaffected cohort");
  await page.reload();
  await expect(include).not.toBeChecked();
  await expect(
    article.getByLabel("Interpretation", { exact: true }),
  ).toHaveValue("Unsaved pin interpretation");
  await expect(
    page.getByLabel("Interpretation and next steps", { exact: true }),
  ).toHaveValue("Check the unaffected cohort");
  await article
    .getByRole("button", { name: "Save interpretation", exact: true })
    .click();
  await expect(page.getByText("Interpretation saved.")).toBeVisible();
  await page
    .getByRole("button", { name: "Draft incident handoff", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Handoff note")).toHaveValue(
    /Check the unaffected cohort/,
  );
  await expect(dialog.getByLabel("Handoff note")).not.toHaveValue(
    new RegExp(excluded),
  );
  await dialog
    .getByLabel("Handoff note")
    .fill("Edited handoff for the next investigator");
  await dialog.getByLabel("Assignee", { exact: true }).click();
  await page.getByRole("option", { name: "Diagnostics Agent" }).click();
  await page.goto("/#telemetry?incident=INC-1114&lens=evidence");
  await page.goBack();
  await page.reload();
  await page
    .getByRole("button", { name: "Draft incident handoff", exact: true })
    .click();
  await expect(dialog.getByLabel("Handoff note")).toHaveValue(
    "Edited handoff for the next investigator",
  );
  await expect(dialog.getByLabel("Assignee", { exact: true })).toHaveText(
    "Diagnostics Agent",
  );
  await dialog
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(include).toBeChecked();
  await expect(
    page.getByLabel("Interpretation and next steps", { exact: true }),
  ).toHaveValue("");
  await page
    .getByRole("button", { name: "Draft incident handoff", exact: true })
    .click();
  await expect(dialog.getByLabel("Handoff note")).not.toHaveValue(
    "Edited handoff for the next investigator",
  );
});

test("fleet combines multiple selected pins into one handoff, and discarding it preserves pin notes", async ({
  page,
  request,
}) => {
  const first = "Fleet bundle first";
  const second = "Fleet bundle second";
  await pin(request, "", first);
  await pin(request, "", second);
  await page.goto("/#telemetry?scope=all&lens=evidence");
  await page
    .getByLabel("Interpretation and next steps", { exact: true })
    .fill("Inspect both fleets together");
  await page
    .getByRole("button", { name: "Draft new incident", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Description", { exact: true })).toHaveValue(
    new RegExp(first + "[\\s\\S]*" + second),
  );
  await expect(dialog.getByLabel("Description", { exact: true })).toHaveValue(
    /Source revision/,
  );
  await dialog
    .getByLabel("Title", { exact: true })
    .fill("Combined fleet regression");
  await page.reload();
  await page
    .getByRole("button", { name: "Draft new incident", exact: true })
    .click();
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue(
    "Combined fleet regression",
  );
  await dialog
    .getByRole("button", { name: "Discard draft", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Discard changes", exact: true })
    .click();
  const article = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: first, exact: true }) });
  await article
    .getByLabel("Interpretation", { exact: true })
    .fill("Separate pin note");
  await page.getByText("Discard handoff draft", { exact: true }).click();
  await page
    .getByRole("button", { name: "Discard handoff", exact: true })
    .click();
  await page.reload();
  await expect(
    article.getByLabel("Interpretation", { exact: true }),
  ).toHaveValue("Separate pin note");
  await expect(
    page.getByLabel("Interpretation and next steps", { exact: true }),
  ).toHaveValue("");
});

test("reopening an edited handoff requires an explicit choice after its evidence changes", async ({
  page,
  request,
}) => {
  const first = "Regeneration retained pin",
    second = "Regeneration excluded pin";
  await pin(request, "INC-1113", first);
  await pin(request, "INC-1113", second);
  await page.goto("/#telemetry?incident=INC-1113&lens=evidence");
  await page
    .getByRole("button", { name: "Draft incident handoff", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Handoff note")
    .fill("Edited narrative referencing " + second);
  await dialog
    .getByRole("button", { name: "Close draft", exact: true })
    .click();
  await page
    .getByRole("checkbox", {
      name: "Include " + second + " in handoff",
      exact: true,
    })
    .uncheck();
  await page
    .getByLabel("Interpretation and next steps", { exact: true })
    .fill("Use current selected evidence");
  await page
    .getByRole("button", { name: "Draft incident handoff", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByLabel("Handoff note")).toHaveValue(
    new RegExp(second),
  );
  await dialog
    .getByRole("button", {
      name: "Rebuild from selected evidence",
      exact: true,
    })
    .click();
  await expect(dialog.getByLabel("Handoff note")).not.toHaveValue(
    new RegExp(second),
  );
  await expect(dialog.getByLabel("Handoff note")).toHaveValue(
    /Use current selected evidence/,
  );
  await expect(
    dialog.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeEnabled();
});
