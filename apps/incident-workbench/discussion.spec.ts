import { choose } from "./picker-test";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { Change, Snapshot } from "./changes";

const api = "/api/incidents";
async function read(request: APIRequestContext): Promise<Snapshot> {
  return (await request.get(api)).json();
}

test("a resolved incident keeps its resolution while responders discuss it and follow up on the rule", async ({
  page,
  request,
}) => {
  const { workspace, revision } = await read(request);
  const incident = workspace.incidents.find(
    (i) => i.status === "Resolved" && i.ruleId,
  )!;
  await page.goto("/#telemetry?incident=" + incident.id + "&lens=activity");
  const question =
    "Was the configuration already active at opening? Check " + revision + ".";
  await page.getByLabel("Comment", { exact: true }).fill(question);
  await page.getByRole("button", { name: "Post comment" }).click();
  const opening = page.getByRole("article").filter({ hasText: question });
  const thread = page.locator(".dc-thread").filter({ hasText: question });
  const link = opening.getByRole("link", { name: "Link to comment" });
  await expect(link).toHaveAttribute("href", /comment=\d+/);
  const permalink = await link.getAttribute("href");
  const filters = page.getByRole("navigation", { name: "Activity filters" });
  await filters.getByRole("button", { name: "Updates" }).click();
  await expect(opening).toBeHidden();
  await filters.getByRole("button", { name: "Comments" }).click();
  await thread.getByRole("button", { name: "Reply", exact: true }).click();
  const reply =
    "The change arrived after the opening in check " + revision + ".";
  await page.getByLabel("Reply", { exact: true }).fill(reply);
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await thread.getByRole("button", { name: "Resolve thread" }).click();
  const reopen = thread.getByRole("button", { name: "Reopen thread" });
  await expect(reopen).toBeVisible();

  await page.goto("/" + permalink);
  await page.reload();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await reopen.click();
  await expect(
    thread.getByRole("button", { name: "Resolve thread" }),
  ).toBeVisible();
  const discuss = opening.getByRole("link", { name: "Discuss on rule" });
  await discuss.focus();
  await expect(discuss).toBeFocused();
  await expect(discuss).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp("#rule/" + incident.ruleId + "\\?"));
  const body = page.getByLabel("Comment", { exact: true });
  await expect(body).toHaveValue(
    /Was the configuration already active[\s\S]*comment=\d+/,
  );
  await body.fill(
    (await body.inputValue()) + "\nCheck the ordering condition.",
  );
  await page.getByRole("button", { name: "Post comment" }).click();
  await opening.getByRole("link", { name: "Open incident comment" }).click();
  await expect(page).toHaveURL("/" + permalink);
  await expect(opening).toBeVisible();
  const saved = (await read(request)).workspace.incidents.find(
    (i) => i.id === incident.id,
  );
  expect(saved).toMatchObject({
    status: "Resolved",
    resolution: incident.resolution,
    owner: incident.owner,
  });
});

test("Mentions searches responders, cancels without switching and remembers a selection", async ({
  page,
}) => {
  await page.goto("/#mentions");
  const person = page.getByRole("combobox", { name: "Demo responder" });
  await person.click();
  const search = page.getByRole("combobox", { name: "Search responders" });
  await expect(search).toBeFocused();
  await search.fill("Agent");
  await expect(page.getByText("No matching responders")).toBeVisible();
  await search.press("Escape");
  await expect(person).toBeFocused();
  await expect(person).toHaveText("Maya Chen");
  await person.click();
  await expect(search).toHaveValue("");
  await search.fill("RIV");
  await search.press("Enter");
  await expect(person).toHaveText("Alex Rivera");
  await choose(page, "Show comments", "Unread mentions");
  await expect(page).toHaveURL(/scope=unread/);
  await page.reload();
  await expect(person).toHaveText("Alex Rivera");
  await expect(
    page.getByRole("combobox", { name: "Show comments" }),
  ).toHaveText("Unread mentions");
});

test("a remote comment on an earlier version preserves the displayed comparison and its review evidence", async ({
  page,
  browser,
  request,
}) => {
  let snapshot = await read(request);
  const id = "discussion-" + snapshot.revision;
  for (const severity of ["Low", "High"] as const) {
    const change: Change = {
      kind: "rule",
      rule: {
        id,
        name: id,
        description: "Check restart priority",
        referenceSql: "SELECT id FROM observations WHERE line LIKE '%restart%'",
        condition: null,
        parentId: null,
        autoResolve: null,
        enabled: true,
        severity,
      },
    };
    const saved = await request.post(api, {
      data: { revision: snapshot.revision, change },
    });
    expect(saved.ok()).toBe(true);
    snapshot = await saved.json();
  }
  await page.goto("/#rule/" + id + "?view=review");
  await page
    .getByRole("button", { name: "Compare v1 with v2" })
    .first()
    .click();
  const comparison = page.getByRole("table", {
    name: "Projected classification totals",
  });
  await expect(comparison).toBeVisible({ timeout: 15000 });

  const other = await browser.newPage();
  await other.goto(new URL("/#mentions", page.url()).href);
  await choose(other, "Demo responder", "Alex Rivera");
  await other.goto(
    new URL("/#rule/" + id + "?view=discussion", page.url()).href,
  );
  await choose(other, "Comment on", "Version 1");
  const note = "Version one missed the severity of this restart in " + id + ".";
  const composer = other.getByLabel("Comment", { exact: true });
  await composer.fill(note + " @May");
  await other.getByRole("button", { name: "@Maya Chen" }).click();
  await expect(composer).toHaveValue(/@Maya Chen/);
  await other.getByRole("button", { name: "Post comment" }).click();
  const comment = other.getByRole("article").filter({ hasText: note });
  await expect(comment).toContainText("Version 1");
  await other.close();
  const mentions = page.getByRole("link", { name: /^Mentions/ });
  await expect(mentions).toContainText("1", { timeout: 10000 });
  await expect(comparison).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Rule views" });
  await tabs.getByRole("link", { name: "Discussion" }).click();
  await page
    .getByLabel("Comment", { exact: true })
    .fill("This applies across versions.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(
    page
      .getByRole("article")
      .filter({ hasText: "This applies across versions." }),
  ).toContainText("Entire rule");
  await tabs.getByRole("link", { name: "Review" }).click();
  await expect(comparison).toBeVisible();
  await page.getByRole("button", { name: "Submit for review" }).click();
  const evidence = page.getByRole("button", {
    name: "Show saved review evidence",
  });
  await expect(evidence).toBeVisible();
  await page.reload();
  await evidence.click();
  await expect(comparison).toBeVisible();
  await mentions.click();
  const mention = page.getByRole("article").filter({ hasText: note });
  await expect(mention).toContainText("Alex Rivera");
  await mention.getByRole("button", { name: "Mark read" }).click();
  await expect(
    mention.getByRole("button", { name: "Mark unread" }),
  ).toBeVisible();
  await mention.getByRole("link").click();
  await expect(
    page.getByRole("article").filter({ hasText: note }),
  ).toContainText("Version 1");
});

test("a link to an earlier reply opens it in a long rule discussion", async ({
  page,
  request,
}) => {
  let snapshot = await read(request);
  async function send(change: Change) {
    const response = await request.post(api, {
      data: { revision: snapshot.revision, change },
    });
    expect(response.ok()).toBe(true);
    snapshot = await response.json();
    return snapshot.revision;
  }
  const actor = "Sam Patel";
  const thread = await send({
    kind: "comment",
    target: { kind: "rule", id: "latency", version: null },
    actor,
    text: "Which signals changed before the rollout?",
  });
  const first = await send({
    kind: "reply",
    thread,
    actor,
    text: "The pool limit changed on the canaries.",
  });
  await send({
    kind: "reply",
    thread,
    actor,
    text: "Peer values stayed stable.",
  });
  await send({
    kind: "reply",
    thread,
    actor,
    text: "The rollout was reverted.",
  });
  await page.goto("/#rule/latency?view=discussion");
  const earlier = page.locator("#comment-" + first);
  await expect(page.locator("#comment-" + thread)).toBeVisible();
  await expect(earlier).toBeHidden();
  await page
    .locator(".dc-thread")
    .filter({ has: earlier })
    .getByText("2 earlier replies", { exact: true })
    .click();
  const link = earlier.getByRole("link", { name: "Link to comment" });
  await expect(link).toHaveAttribute("title", "Link to comment");
  await expect(link.locator("svg")).toBeVisible();
  await page.mouse.move(0, 0);
  if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
    await expect(link).toHaveCSS("opacity", "0");
    await link.focus();
    await expect(link).toHaveCSS("opacity", "1");
    await link.blur();
    await earlier.hover();
  }
  await expect(link).toHaveCSS("opacity", "1");
  await link.click();
  await expect(page).toHaveURL(new RegExp("comment=" + first + "$"));
  await page.reload();
  await expect(earlier).toBeVisible();
  await expect(earlier).toBeInViewport();
});

test("a manual incident offers a rule picker only when starting a discussion", async ({
  page,
  request,
}) => {
  const { workspace } = await read(request);
  const incident = workspace.incidents.find((i) => !i.ruleId)!;
  const rule = workspace.rules.find((r) => r.id === "restart-config")!;
  await page.goto("/#telemetry?incident=" + incident.id + "&lens=activity");
  const text = "Compare this report with a rule";
  await page.getByLabel("Comment", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  const comment = page.getByRole("article").filter({ hasText: text });
  const picker = comment.getByRole("combobox", { name: "Discussion rule" });
  await expect(picker).toBeHidden();
  await comment.getByRole("button", { name: "Discuss on rule" }).click();
  await picker.click();
  const search = page.getByRole("combobox", { name: "Search rules" });
  await search.fill("after configuration");
  await expect(
    page.getByRole("option", { name: rule.name, exact: true }),
  ).toBeVisible();
  await search.fill(rule.id);
  await search.press("Enter");
  await expect(picker).toHaveText(rule.name);
  await comment.getByRole("link", { name: "Open draft" }).click();
  await expect(page).toHaveURL(
    new RegExp("#rule/" + rule.id + "[?]view=discussion&fromComment="),
  );
  await expect(page.getByLabel("Comment", { exact: true })).toHaveValue(
    /Compare this report with a rule[\s\S]*comment=/,
  );
});
