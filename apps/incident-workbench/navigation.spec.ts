import { choose } from "./picker-test";
import { expect, test } from "@playwright/test";
import type { Snapshot } from "./changes";

test("the full inbox table fits at an intermediate desktop width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1070, height: 900 });
  await page.goto("/#inbox");
  await page
    .getByRole("button", { name: "Incident details", pressed: true })
    .click();
  const table = page.getByRole("table", { name: "Incidents" });
  await expect(
    table.getByRole("columnheader", { name: "Actions" }),
  ).toBeVisible();
  const fits = await table.locator("..").evaluate((scroller) => {
    return scroller.scrollWidth <= scroller.clientWidth;
  });
  expect(fits).toBe(true);
});

test("the inbox page scrolls to incident activity and reveals details for a lower row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.goto("/#inbox");
  const details = page.getByRole("complementary", { name: "Incident details" });
  const comment = details.getByRole("textbox", {
    name: "Comment",
    exact: true,
  });
  await expect(comment).toBeHidden();
  await details.getByText("Activity", { exact: true }).press("Enter");
  await expect(comment).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(comment).not.toBeInViewport();
  const distance = await comment.evaluate(
    (input) => input.getBoundingClientRect().top - window.innerHeight / 2,
  );
  await details.getByRole("combobox", { name: "Status", exact: true }).hover();
  await page.mouse.wheel(0, distance);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await expect(comment).toBeInViewport();

  const lastIncident = page
    .getByRole("table", { name: "Incidents" })
    .getByRole("row")
    .last()
    .getByRole("button");
  const title = await lastIncident.innerText();
  await lastIncident.click();
  await expect(
    details.getByRole("heading", { name: title, exact: true }),
  ).toBeInViewport();
});

test("the active queue follows an incident and stays usable when collapsed", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(
    page.getByRole("heading", { name: "Incident overview" }),
  ).toBeVisible();
  await expect(
    nav.getByRole("link", { name: "Reports", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("combobox")).toHaveCount(0);
  const critical = nav.getByRole("link", { name: /^Critical/ });
  await critical.click();
  await expect(critical).toHaveAttribute("aria-current", "page");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1113" })
    .getByRole("link")
    .click();
  await expect(
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Inbox", exact: true }),
  ).toHaveAttribute("href", /queue=critical/);
  await expect(critical).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(critical).toBeVisible();
  await nav.getByRole("link", { name: /Assigned to me/ }).click();
  await expect(
    nav.getByRole("link", { name: /Assigned to me/ }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/owner=Maya\+Chen/);
  await nav.getByRole("link", { name: "Incidents", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Incident overview" }),
  ).toBeVisible();
});
test("claim records the existing responder in activity", async ({
  page,
  request,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("incident-workbench.responder", "Sam Patel"),
  );
  await page.goto("/#telemetry?incident=INC-1113");
  try {
    const owner = page.getByLabel("Assign INC-1113");
    await owner.press("a");
    await expect(owner).toHaveText("Unassigned");
    await choose(page, "Assign INC-1113", "Alex Rivera");
    const details = page.getByRole("complementary", {
      name: "Incident details",
    });
    await expect(details.getByLabel("Assignee", { exact: true })).toHaveText(
      "Alex Rivera",
    );
    await expect(
      details.getByRole("button", { name: "Include investigation summary" }),
    ).toBeVisible();
    await expect(details.getByLabel("Activity note")).toHaveValue("");
    await details.getByRole("button", { name: "Save changes" }).click();
    await details
      .getByRole("button", { name: "Close incident details", exact: true })
      .click();
    await expect(owner).toHaveText("Alex Rivera");
    await page.reload();
    await expect(owner).toHaveText("Alex Rivera");
    await choose(page, "Assign INC-1113", "Unassigned");
    await page.getByRole("button", { name: "Assign to me" }).click();
    await expect(page.getByLabel("Assign INC-1113")).toHaveText("Sam Patel");
    await page.getByRole("button", { name: "Activity", exact: true }).click();
    await expect(
      page
        .locator(".iw-history")
        .getByText("Sam Patel", { exact: true })
        .first(),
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
  await nav.getByRole("link", { name: "My latency queue" }).click();
  await expect(page).toHaveURL(/q=INC-1113/);
  await page.getByRole("button", { name: "Unpin view" }).click();
  await nav.getByRole("link", { name: "Latency investigation" }).click();
  await expect(page).toHaveURL(/incident=INC-1113/);
  await page.getByRole("button", { name: "Unpin view" }).click();
  await expect(nav.getByText("Pinned views")).toHaveCount(0);
});

test("collapsing a group preserves selection and skips hidden incidents", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#inbox");
  await choose(page, "Group by", "Group by status");
  const group = page
    .getByRole("rowheader", { name: /^New ·/ })
    .getByRole("button");
  const selected = page.getByRole("checkbox", {
    name: "Select INC-1113",
    exact: true,
  });
  await selected.check();
  const preview = page.getByRole("complementary", { name: "Incident details" });
  await expect(preview).toContainText("INC-1113");
  const row = page.getByRole("row").filter({ has: selected });
  expect(
    await row.evaluate((el) => getComputedStyle(el).backgroundColor),
  ).not.toBe(
    await group.evaluate(
      (el) => getComputedStyle(el.closest("th")!).backgroundColor,
    ),
  );
  await group.press("Enter");
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(group).toContainText("1 selected");
  await expect(selected).toHaveCount(0);
  await expect(
    preview.getByRole("heading", { name: "Request latency spike" }),
  ).toHaveCount(0);
  const collapse = page.getByRole("button", {
    name: "Collapse all",
    exact: true,
  });
  const expand = page.getByRole("button", { name: "Expand all", exact: true });
  await expect(expand).toBeEnabled();
  await collapse.click();
  await expect(collapse).toBeDisabled();
  await expect(preview).toBeHidden();
  await expect(group).toContainText("1 selected");
  await page.getByRole("button", { name: "Show details", exact: true }).click();
  await expect(preview).toContainText("INC-1113");
  await expect(selected).toBeChecked();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await collapse.click();
  await choose(page, "Group by", "Group by rule");
  await expect(selected).toBeChecked();
  await choose(page, "Group by", "Group by status");
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expand.click();
  await expect(expand).toBeDisabled();
  await expect(selected).toBeChecked();
  await group.click();
  await group.press("Space");
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(selected).toBeChecked();
  await expect(preview).toContainText("INC-1113");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Evidence and Activity keep the investigation controls aligned", async ({
  page,
}) => {
  await page.goto("/#telemetry?incident=INC-1113");
  const nav = page.getByRole("navigation", { name: "Investigation views" });
  const evidence = nav.getByRole("button", { name: /^Evidence/ });
  await expect(nav.getByRole("button", { name: "Handoff" })).toHaveCount(0);
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await nav.getByRole("button", { name: "Timeline" }).click();
    const positions = () =>
      nav.getByRole("button").evaluateAll((nodes) =>
        nodes.map((n) => {
          const { left, top } = n.getBoundingClientRect();
          return [Math.round(left), Math.round(top)];
        }),
      );
    const before = await positions();
    await evidence.click();
    await expect(evidence).toHaveAttribute("aria-pressed", "true");
    expect(await positions()).toEqual(before);
    await nav.getByRole("button", { name: "Activity" }).click();
    expect(await positions()).toEqual(before);
    await expect(
      page.getByRole("button", { name: "Incident details" }),
    ).toBeVisible();
  }
});

test("native menu wrappers leave the visible frame to the panel", async ({
  page,
}) => {
  await page.goto("/#inbox");
  const theme = page.getByRole("button", { name: /^Theme:/ });
  await theme.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemradio").first()).toBeFocused();
  await expect(menu.locator("..")).toHaveCSS("border-width", "0px");
  await expect(menu.locator("..")).toHaveCSS("padding", "0px");
  await expect(menu).toHaveCSS("border-style", "solid");
  await page.keyboard.press("Escape");
  await expect(theme).toBeFocused();

  await page.getByRole("combobox", { name: "Group by" }).click();
  const list = page.getByRole("listbox");
  await expect(list.locator("..")).toHaveCSS("border-width", "0px");
  await expect(list.locator("..")).toHaveCSS("padding", "0px");
  await expect(list).toHaveCSS("border-style", "solid");
});

test("inbox filters overlay the queue and dismiss one level at a time", async ({
  page,
}) => {
  await page.goto("/#inbox");
  const trigger = page.getByRole("button", { name: "Filters", exact: true });
  const queue = page.getByRole("region", { name: "Incident queue" });
  await expect(queue).toBeVisible();
  const top = (await queue.boundingBox())!.y;
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name: "Inbox filters" });
  await expect(panel).toBeVisible();
  expect((await queue.boundingBox())!.y).toBe(top);
  await panel.getByRole("combobox", { name: "All sources" }).click();
  await page.getByRole("combobox", { name: "Search rules" }).press("Escape");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("heading", { name: "Incident inbox" }).click();
  await expect(panel).toBeHidden();
  await trigger.click();
  await panel.getByRole("button", { name: "Close filters" }).click();
  await expect(panel).toBeHidden();
});

test("filter counts update in place and Reset preserves the queue search", async ({
  page,
}) => {
  await page.goto("/#inbox");
  const search = page.getByRole("searchbox", { name: "Search incidents" });
  await search.fill("INC-1113");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Inbox filters" });
  const reset = panel.getByRole("button", { name: "Reset" });
  await expect(reset).toBeDisabled();
  await expect(panel.getByRole("status")).toHaveText("1 matching incident");
  await choose(page, "All severities", "Medium");
  await expect(panel.getByRole("status")).toHaveText("0 matching incidents");
  await choose(page, "All sources", "Human report");
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(panel.getByRole("status")).toHaveText("1 matching incident");
  await expect(search).toHaveValue("INC-1113");
});

test("incident details separate readable evidence from Activity and keeps severity bars evenly spaced", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#inbox");
  await page
    .getByRole("row")
    .filter({ hasText: "INC-1110" })
    .getByText("TLS handshake failure", { exact: true })
    .click();
  const preview = page.getByRole("complementary", { name: "Incident details" });
  const evidence = preview
    .getByText(/ERROR uplink TLS handshake failed/)
    .first();
  await expect(evidence).toBeVisible();
  expect(
    await evidence.evaluate((e) => getComputedStyle(e).fontFamily),
  ).toEqual(await preview.evaluate((e) => getComputedStyle(e).fontFamily));
  await preview.getByText("Activity", { exact: true }).click();
  const filters = preview.getByRole("navigation", { name: "Activity filters" });
  const box = (await evidence.boundingBox())!;
  expect((await filters.boundingBox())!.y - box.y - box.height).toBeGreaterThan(
    16,
  );
  const bars = await preview.locator(".iw-bars > span").evaluateAll((nodes) =>
    nodes.map((node) => {
      const { x, width } = node.getBoundingClientRect();
      return { x, width };
    }),
  );
  expect(bars).toHaveLength(4);
  const offsets = bars.map(({ x }) => x - bars[0]!.x);
  expect(offsets.every(Number.isInteger)).toBe(true);
  expect(new Set(bars.map((b) => b.width)).size).toBe(1);
  expect(Number.isInteger(bars[0]!.width)).toBe(true);
});

test("the inbox source picker finds a rule by ID and can clear the filter", async ({
  page,
}) => {
  await page.goto("/#inbox");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const source = page.getByRole("combobox", { name: "All sources" });
  await source.click();
  const search = page.getByRole("combobox", { name: "Search rules" });
  await search.fill("restart-config");
  await search.press("Enter");
  await expect(page).toHaveURL(/rule=restart-config/);
  await expect(source).toContainText("Restart after configuration change");
  await choose(page, "All sources", "All sources");
  await expect(page).not.toHaveURL(/rule=/);
  await expect(source).toHaveText("All sources");
});

test("searches hundreds of owners and keeps cancellation separate from assignment", async ({
  page,
  request,
}) => {
  const snapshot: Snapshot = await (await request.get("/api/incidents")).json();
  const resolved = snapshot.workspace.incidents.find(
    (i) => i.status === "Resolved",
  );
  if (!resolved) throw Error("Expected a resolved sample incident");
  const extra = Array.from({ length: 500 }, (_, index) => ({
    ...resolved,
    id: "INC-" + (9000 + index),
    owner: "Responder " + index,
  }));
  await page.route("**/api/incidents", (route) =>
    route.fulfill({
      json: {
        ...snapshot,
        workspace: {
          ...snapshot.workspace,
          incidents: [...snapshot.workspace.incidents, ...extra],
        },
      },
    }),
  );
  await page.goto("/#inbox");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const filter = page.getByRole("combobox", { name: "All assignees" });
  await filter.click();
  const search = page.getByRole("combobox", { name: "Search assignees" });
  await expect(search).toBeFocused();
  await search.fill("nobody here");
  await expect(page.getByText("No matching assignees")).toBeVisible();
  await search.fill("ONDER 499");
  await search.press("Enter");
  await expect(filter).toHaveText("Responder 499");
  await expect(page).toHaveURL(/owner=Responder\+499/);
  await filter.click();
  await expect(search).toHaveValue("");
  await search.fill("Unassigned");
  await search.press("Escape");
  await expect(filter).toBeFocused();
  await expect(filter).toHaveText("Responder 499");
  await choose(page, "All assignees", "All assignees");
  await page.getByRole("button", { name: "Report incident" }).click();
  const owner = page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Assignee", exact: true });
  await owner.click();
  await expect(search).toBeFocused();
  await search.fill("Responder 499");
  await search.press("Escape");
  await expect(owner).toBeFocused();
  await expect(owner).toHaveText("Unassigned");
  await owner.click();
  await search.fill("499");
  await search.press("Enter");
  await expect(owner).toHaveText("Responder 499");
  await owner.click();
  await page.getByRole("option", { name: "Unassigned", exact: true }).click();
  await expect(owner).toHaveText("Unassigned");
});

test("incident and detection rule titles share hover and keyboard cues", async ({
  page,
}) => {
  await page.goto("/#inbox");
  const incident = page.locator(".iw-ticket").first();
  await incident.hover();
  await expect(incident).toHaveCSS("text-decoration-line", "underline");
  const accent = await incident.evaluate(
    (node) => getComputedStyle(node).color,
  );
  await page.goto("/#rules");
  const row = page.locator("a.ir-rule").first();
  const title = row.locator(".ir-rule-name strong");
  await row.hover();
  await expect(title).toHaveCSS("color", accent);
  await expect(title).toHaveCSS("text-decoration-line", "underline");
  await expect(row.locator(".ir-rule-name p").first()).toHaveCSS(
    "text-decoration-line",
    "none",
  );
  await page.mouse.move(0, 0);
  await page.keyboard.press("Tab");
  await row.focus();
  await expect(row).toBeFocused();
  await expect(title).toHaveCSS("text-decoration-line", "underline");
});
