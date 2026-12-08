import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("the active queue follows an incident and stays usable when collapsed", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const critical = nav.getByRole("link", { name: /^Critical/ });
  await critical.click();
  await expect(critical).toHaveAttribute("aria-current", "page");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link")
    .click();
  await expect(page.getByRole("link", { name: "Back to inbox" })).toBeVisible();
  await expect(critical).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(critical).toBeVisible();
  await nav.getByRole("link", { name: /Assigned to me/ }).click();
  await expect(
    nav.getByRole("link", { name: /Assigned to me/ }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/owner=Maya\+Chen/);
  await nav.getByLabel("Demo responder").selectOption("Alex Rivera");
  await expect(page).toHaveURL(/owner=Alex\+Rivera/);
  await page.reload();
  await expect(nav.getByLabel("Demo responder")).toHaveValue("Alex Rivera");
});
test("claim records the chosen demo responder in activity", async ({
  page,
  request,
}) => {
  await page.goto("/#telemetry?incident=INC-1113");
  await page.getByLabel("Demo responder").selectOption("Sam Patel");
  try {
    await page.getByRole("button", { name: "Assign to me" }).click();
    await expect(page.getByLabel("Assign INC-1113")).toHaveValue("Sam Patel");
    await page.getByRole("button", { name: "Activity", exact: true }).click();
    await expect(
      page.locator(".iw-history").getByText(/· Sam Patel/),
    ).toBeVisible();
    await page.getByRole("link", { name: /Assigned to me/ }).click();
    await expect(
      page.getByRole("row").filter({ hasText: "INC-1113" }),
    ).toBeVisible();
  } finally {
    const snapshot: Snapshot = await (
      await request.get("/api/incidents")
    ).json();
    await request.post("/api/incidents", {
      data: {
        revision: snapshot.revision,
        change: {
          kind: "triage",
          ids: ["INC-1113"],
          patch: { owner: "" },
          note: "",
        },
      },
    });
  }
});
test("personal pins reopen queue and investigation filters and can be removed", async ({
  page,
}) => {
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const responder = nav.getByLabel("Demo responder");
  const pin = async (name: string) => {
    await page.getByRole("button", { name: "Pin view", exact: true }).click();
    await page.getByLabel("View name").fill(name);
    await page.getByRole("button", { name: "Pin to sidebar" }).click();
    await expect(nav.getByRole("link", { name })).toHaveAttribute(
      "aria-current",
      "page",
    );
  };
  await page.goto("/#inbox?status=Open&q=INC-1113");
  await pin("My latency queue");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link")
    .click();
  await expect(
    nav.getByRole("link", { name: "My latency queue" }),
  ).toHaveAttribute("aria-current", "page");
  await pin("Latency investigation");
  await page.reload();
  await responder.selectOption("Jordan Kim");
  await expect(nav.getByRole("link", { name: "My latency queue" })).toHaveCount(
    0,
  );
  await responder.selectOption("Maya Chen");
  await nav.getByRole("link", { name: "My latency queue" }).click();
  await expect(page).toHaveURL(/q=INC-1113/);
  await page.getByRole("button", { name: "Unpin view" }).click();
  await nav.getByRole("link", { name: "Latency investigation" }).click();
  await expect(page).toHaveURL(/incident=INC-1113/);
  await page.getByRole("button", { name: "Unpin view" }).click();
  await expect(nav.getByText("Pinned views")).toHaveCount(0);
});
