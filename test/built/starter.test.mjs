import assert from "node:assert/strict";
import { promisify } from "node:util";
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { statementId } from "./starter-id.mjs";

test("a standalone table app works offline and requires a viewer when hosted", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "starter-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const cwd = join(temp, "orders");
  const cli = [
    "--conditions=analytics-source",
    "--import",
    "tsx",
    "apps/starter/tools/cli.ts",
  ];
  const ea = (...args) =>
    execFileSync(process.execPath, [...cli, ...args], {
      encoding: "utf8",
      stdio: "pipe",
    });
  const table = "main.sales.orders";
  const schema = ["--schema", "apps/starter/test/orders.json"];
  const create = (...args) =>
    promisify(execFile)(process.execPath, [...cli, "create", ...args]);
  const studio = join(temp, "studio");
  await Promise.all([
    create(cwd, "--table", table, ...schema, "--workflow"),
    create(studio),
  ]);
  for (const [dir, workflow] of [
    [studio, false],
    [cwd, true],
  ]) {
    const { dependencies } = JSON.parse(
      await readFile(join(dir, "package.json"), "utf8"),
    );
    assert.equal(
      "@effective-analytics/databricks-lakebase" in dependencies,
      workflow,
    );
    assert.equal("@effective-analytics/databricks-jobs" in dependencies, false);
    assert.equal(
      "@effective-analytics/databricks-genie" in dependencies,
      false,
    );
    assert.equal(
      "@effective-analytics/workbench-collaboration" in dependencies,
      false,
    );
  }
  await assert.rejects(readFile(join(studio, "src/workflow/api.ts")), {
    code: "ENOENT",
  });
  assert.doesNotMatch(
    await readFile(join(studio, "src/report.ts"), "utf8"),
    /workflow|reviews/,
  );
  for (const args of [["install"], ["run", "check"]]) {
    execFileSync("pnpm", args, {
      cwd: studio,
      stdio: "inherit",
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
  }
  assert.throws(() => ea("create", cwd), /never replaced/);
  const lookup = join(cwd, "src/regions.ts");
  const options = [...schema, "--columns", "region", "--relation", "Regions"];
  ea("inspect", table, ...options, "--out", lookup);
  ea("inspect", table, ...options, "--check", lookup);
  assert.match(
    await readFile(lookup, "utf8"),
    /const Regions = Q.relation\("Regions"/,
  );
  const fields = join(cwd, "src/fields.ts");
  ea("inspect", table, ...schema, "--check", fields);
  assert.throws(
    () =>
      ea("inspect", table, ...schema, "--columns", "region", "--check", fields),
    /declaration changed/,
  );
  assert.throws(
    () => ea("inspect", table, ...schema, "--out", fields),
    /writable file/,
  );
  assert.equal(await readFile(fields, "utf8"), ea("inspect", table, ...schema));
  assert.match(
    await readFile(
      join(cwd, ".agents/skills/effective-analytics/SKILL.md"),
      "utf8",
    ),
    /pnpm ea create/,
  );
  for (const args of [["install"], ["test"], ["run", "stage"]]) {
    execFileSync("pnpm", args, {
      cwd,
      stdio: "inherit",
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
  }
  let logs = "";
  async function serve(mode, directory = cwd, reviewsUrl) {
    const preload =
      mode === "viewer"
        ? ["--import", new URL("./starter-warehouse.mjs", import.meta.url).href]
        : [];
    const child = spawn(process.execPath, [...preload, "dist/src/server.js"], {
      cwd: directory,
      env: {
        ...process.env,
        APP_BIND_HOST: "127.0.0.1",
        DATABRICKS_APP_PORT: "0",
        REPORT_SOURCE: mode,
        DATABRICKS_APP_NAME: mode === "viewer" ? "orders" : undefined,
        REVIEW_DATA_API_URL: reviewsUrl,
        DATABRICKS_HOST: "https://workspace.invalid",
        DATABRICKS_WAREHOUSE_ID: "test",
        WAREHOUSE_MAX_CONCURRENCY: "1",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => {
      child.kill();
    });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Starter did not listen")),
        15000,
      );
      child.once("exit", () => {
        clearTimeout(timer);
        reject(new Error("Starter exited"));
      });
      child.stdout.on("data", (chunk) => {
        if (mode === "viewer") logs += chunk;
        const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (url) {
          clearTimeout(timer);
          resolve(url);
        }
      });
    });
  }
  const viewer = await serve("viewer");
  const denied = await fetch(viewer + "/api/records", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("cache-control"), "no-store");
  await expect.poll(() => logs).toContain(denied.headers.get("x-report-id"));
  assert.match(logs, /statementCount: 0/);
  assert.equal((await fetch(viewer + "/api/warehouse-status")).status, 403);
  // Both requests have delegation. Only a rejected viewer token is forbidden.
  for (const [token, status, tag] of [
    ["expired", 403, "Forbidden"],
    ["outage", 502, "QueryFailed"],
  ]) {
    const response = await fetch(viewer + "/api/records", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-user": "viewer",
        "x-forwarded-access-token": token,
      },
      body: "{}",
    });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { _tag: tag });
  }
  const write = (base, payload) =>
    fetch(base + "/api/reviews", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  const sample = {
    _tag: "Submit",
    id: crypto.randomUUID(),
    subject: "Check",
    groupKey: null,
    reviewer: "Ava",
  };
  assert.equal((await fetch(viewer + "/api/reviews")).status, 403);
  assert.equal((await write(viewer, sample)).status, 403);
  const demo = await serve("demo");
  assert.equal((await write(demo, { ...sample, subject: " " })).status, 400);
  const crossSite = await fetch(demo + "/api/reviews", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify(sample),
  });
  assert.equal(crossSite.status, 403);
  assert.equal(
    (await fetch(demo + "/api/reviews")).headers.get("cache-control"),
    "no-store",
  );
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const plain = await browser.newPage();
  const ready = Promise.withResolvers();
  await plain.route("**/api/records", async (route) => {
    await ready.promise;
    await route.continue();
  });
  const progress = plain.getByRole("region", { name: "Query progress" });
  try {
    await plain.goto(await serve("demo", studio));
    await expect(plain.locator(".wb-skeleton-plot")).toBeVisible();
    await expect(plain.locator(".wb-skeleton-table")).toBeVisible();
    await expect(progress.getByText("Loading records…")).toBeVisible();
  } finally {
    ready.resolve();
  }
  await expect(plain.getByText(/returned rows/).first()).toBeVisible();
  await expect(progress).toHaveCount(0);
  await expect(plain.locator(".wb-skeleton")).toHaveCount(0);
  await plain.close();

  const page = await browser.newPage();
  await page.clock.install();
  const asViewer = (token) =>
    page.setExtraHTTPHeaders({
      "x-forwarded-user": "viewer",
      "x-forwarded-access-token": token,
    });
  await asViewer("startup");
  await page.goto(viewer);
  const notice = page.getByRole("region", { name: "Query progress" });
  const cancel = page.getByRole("button", { name: "Cancel loading records" });
  const timer = notice.getByRole("timer", { name: "Elapsed time for records" });
  await expect(notice.getByText("SQL warehouse is starting…")).toBeVisible({
    timeout: 10000,
  });
  await expect(notice.getByText("Loading records…")).toBeVisible();
  await expect(timer).toHaveCount(0);
  await expect(notice.locator(".wb-spinner")).toBeVisible();
  await expect(cancel).toBeVisible();
  // A second read waits behind the first. Its own viewer must be used after admission.
  const queued = fetch(viewer + "/api/records", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-user": "second",
      "x-forwarded-access-token": "ready",
    },
    body: "{}",
  });
  await expect(page.getByText("SQL warehouse is starting…")).toHaveCount(0);
  await expect(
    page.locator(".report-loading .wb-skeleton-table"),
  ).toBeVisible();
  await expect(page.locator(".wb-skeleton-plot")).toBeVisible();
  for (const name of ["Groups", "Table"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.locator(".wb-skeleton-plot")).toHaveCount(0);
    await expect(page.locator(".wb-skeleton-table")).toBeVisible();
    await expect(notice).toHaveCount(1);
    await expect(cancel).toBeVisible();
  }
  assert.ok(!logs.includes(statementId(2)));
  const leaveReport = page.getByRole("link", { name: "Reviews", exact: true });
  await leaveReport.click();
  await expect
    .poll(() => logs)
    .toContain(`Cancelled /api/2.0/sql/statements/${statementId(1)}/cancel`);
  const second = await queued;
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), []);
  await expect.poll(() => logs).toContain(second.headers.get("x-report-id"));
  assert.match(logs, /Interrupted/);
  assert.match(logs, /statementCount: 2/);
  assert.match(logs, new RegExp(`${statementId(2)}.*${statementId(3)}`, "s"));
  await expect(page.getByText("SQL warehouse is starting…")).toHaveCount(0);

  await asViewer("ready");
  const loaded = page.waitForResponse((response) =>
    response.url().endsWith("/api/records"),
  );
  await page.getByRole("link", { name: "Overview" }).click();
  const report = await loaded;
  assert.equal(report.status(), 200);
  assert.equal(report.headers()["cache-control"], "no-store");
  assert.match(report.headers()["x-report-id"], /^[0-9a-f-]{36}$/);
  await expect.poll(() => logs).toContain(report.headers()["x-report-id"]);
  assert.match(logs, new RegExp(`${statementId(4)}.*${statementId(5)}`, "s"));
  assert.doesNotMatch(logs, /Bearer |SELECT |DESCRIBE TABLE/);
  await asViewer("denied-probe");
  const statusCheck = () =>
    page.waitForResponse((response) =>
      response.url().endsWith("/api/warehouse-status"),
    );
  const checked = statusCheck();
  await page.getByRole("button", { name: /Refresh/ }).click();
  assert.equal(await (await checked).json(), "done");
  await expect(page.locator(".summary").getByRole("status")).toContainText(
    "Refreshing…",
  );
  await leaveReport.click();
  await expect
    .poll(() => logs)
    .toContain(`Cancelled /api/2.0/sql/statements/${statementId(6)}/cancel`);
  const waitForSlowQuery = async (button) => {
    const probe = statusCheck();
    await button.click();
    await probe;
    await expect(notice).toBeVisible();
    await expect(timer).toHaveCount(0);
    await page.clock.fastForward(30_000);
    await expect(notice.getByText(/Taking longer/)).toBeVisible();
    await expect(cancel).toBeVisible();
  };
  await waitForSlowQuery(page.getByRole("link", { name: "Overview" }));
  await expect(notice.getByRole("status")).toHaveText("Loading records…");
  await expect(timer).toHaveText(/^0:[3-5]\d$/);
  const elapsed = await timer.textContent();
  await expect(timer).not.toHaveText(elapsed);
  await cancel.click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Query cancelled.");
  await expect
    .poll(() => logs)
    .toContain(`Cancelled /api/2.0/sql/statements/${statementId(7)}/cancel`);
  await asViewer("ready");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No rows matched this report.")).toBeVisible();
  await asViewer("denied-probe");
  await waitForSlowQuery(page.getByRole("button", { name: /Refresh/ }));
  await cancel.click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText(
    "Refresh cancelled. Showing previous results.",
  );
  await expect(page.getByText("No rows matched this report.")).toBeVisible();
  await expect
    .poll(() => logs)
    .toContain(`Cancelled /api/2.0/sql/statements/${statementId(10)}/cancel`);
  await asViewer("ready");
  await page.getByRole("button", { name: /Refresh/ }).click();
  await expect(page.getByRole("status")).toContainText("0 rows");
  await expect(notice).toHaveCount(0);
  await page.setExtraHTTPHeaders({});
  const filtered = demo + "/?region=West#sales";
  let reads = 0;
  let documents = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/records")) reads++;
    if (request.resourceType() === "document") documents++;
  });
  await page.route(
    "**/api/records",
    (route) =>
      route.fulfill({
        status: 502,
        json: { _tag: "QueryFailed" },
      }),
    { times: 1 },
  );
  await page.goto(filtered);
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(page.getByRole("alert")).toContainText("Could not load");
  const failed = page.getByRole("region", { name: "Query failed" });
  await failed.getByText("Details").click();
  await expect(failed).toContainText("Could not load this report.");
  await failed.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(failed).toHaveCount(0);
  await expect(retry).toBeVisible();
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/api/records"),
  );
  await retry.click();
  const rows = await (await response).json();
  assert.equal(rows.find((r) => String(r.order_id) === "1001").net_usd, "3.02");
  assert.equal(
    new Set(rows.filter((r) => r.region === "West").map((r) => r.channel)).size,
    3,
  );
  await expect(page).toHaveURL(filtered);
  const all = page.getByText("48 returned rows");
  const part = page.getByText("12 returned rows");
  await expect(all).toBeVisible();
  const north = page.getByRole("button", { name: "North: 12" });
  const accent = async (color) => {
    await expect(north).toHaveCSS("color", color);
    await expect(page.locator(".mast rect")).toHaveCSS("fill", color);
    await expect(page.locator("nav [aria-current]")).toHaveCSS("color", color);
  };
  await page.emulateMedia({ colorScheme: "light" });
  await accent("rgb(59, 84, 105)");
  await page.emulateMedia({ colorScheme: "dark" });
  await accent("rgb(157, 187, 204)");
  await expect(page.locator(".overview")).toHaveCSS(
    "background-color",
    "rgb(35, 35, 35)",
  );
  const brand = await page.addStyleTag({
    content:
      "html[data-analytics-ui] { --wb-accent: light-dark(#4338ca, #a5b4fc); }",
  });
  await accent("rgb(165, 180, 252)");
  await page.emulateMedia({ colorScheme: "light" });
  await accent("rgb(67, 56, 202)");
  await brand.evaluate((el) => el.remove());
  await accent("rgb(59, 84, 105)");
  await north.hover();
  await expect(page.getByRole("tooltip")).toHaveText("North: 12");
  await expect(page).toHaveURL(filtered);
  await north.press("Space");
  await expect(north).toBeFocused();
  await expect(north).toHaveAttribute("aria-pressed", "true");
  await expect(part).toBeVisible();
  const selected = page.url();
  const url = new URL(selected);
  assert.equal(url.searchParams.get("region"), "West");
  assert.equal(url.searchParams.get("group"), "North");
  assert.equal(url.hash, "#sales");
  await page.getByRole("link", { name: "Table", exact: true }).click();
  const tableUrl = demo + "/rows?group=North";
  await expect(page).toHaveURL(tableUrl);
  await expect(north).toHaveCount(0);
  await expect(part).toBeVisible();
  await page.goBack();
  await expect(north).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(all).toBeVisible();
  await page.goForward();
  await expect(part).toBeVisible();
  await expect(page).toHaveURL(selected);
  assert.equal(documents, 1);
  assert.equal(reads, 2, "retry is the only additional read");
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/records")),
    page.getByRole("button", { name: /Refresh/ }).click(),
  ]);
  await expect(part).toBeVisible();
  await expect(page).toHaveURL(selected);
  await north.click();
  await expect(all).toBeVisible();
  await expect(page).toHaveURL(filtered);
  await page.goto(tableUrl);
  await expect(part).toBeVisible();
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(north).toHaveAttribute("aria-pressed", "true");
  await page.getByText("View chart data").click();
  await page
    .locator("details")
    .getByRole("button", { name: "North: 12" })
    .click();
  await expect(all).toBeVisible();
  await page.getByText("View chart data").click();
  const beforeGroups = reads;
  await page.getByRole("link", { name: "Groups" }).click();
  await expect(page).toHaveTitle("Groups · Orders");
  await expect(page.getByText("4 returned rows")).toBeVisible();
  await page
    .getByRole("button", { name: "Sort by Group", exact: true })
    .click();
  const first = page.locator("tbody tr").first();
  await expect(first).toContainText("East");
  const drill = first.getByRole("link", { name: "View East" });
  await expect(drill).toHaveAttribute("href", "/rows?group=East");
  await drill.press("Enter");
  await expect(page).toHaveURL(demo + "/rows?group=East");
  await expect(part).toBeVisible();
  await expect(page.locator("tbody tr").first()).toContainText("East");
  await page.goBack();
  await expect(page).toHaveURL(demo + "/groups");
  assert.equal(reads, beforeGroups);
  await page.reload();
  await expect(page.getByRole("link", { name: "View East" })).toBeVisible();

  await page.goto(demo + "/?group=Missing");
  await expect(page.getByRole("alert")).toContainText("unavailable");
  await expect(all).toHaveCount(0);
  await page.getByRole("button", { name: "All rows" }).click();
  await expect(all).toBeVisible();
  const beforeInvalid = reads;
  for (const path of ["/?group=", "/groups?group=West&group=North"]) {
    await page.goto(demo + path);
    await expect(page.getByRole("alert")).toContainText("Invalid filters");
    assert.equal(reads, beforeInvalid);
  }
  await page.getByRole("link", { name: "Reset filters" }).click();
  await expect(all).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /South/ }).click();
  await expect(part).toBeVisible();
  await expect(page).toHaveURL(demo + "/?group=South");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );

  const held = Promise.withResolvers();
  await page.route(
    "**/api/reviews",
    async (route) => {
      await held.promise;
      await route.abort();
    },
    { times: 1 },
  );
  await page.getByRole("link", { name: "New request" }).click();
  await expect(page).toHaveURL(demo + "/request?group=South");
  try {
    const placeholder = page.locator(".workflow .wb-skeleton");
    await expect(placeholder).toHaveCount(2);
    await expect(placeholder.first()).toHaveCSS("animation-name", "wb-pulse");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(placeholder.first()).toHaveCSS("animation-name", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(notice).toHaveCount(1);
    await expect(notice.getByText("Loading requests…")).toBeVisible();
    await page.getByRole("link", { name: "Reviews", exact: true }).click();
    await expect(page.locator(".workflow .wb-skeleton")).toHaveCount(4);
    await notice
      .getByRole("button", { name: "Cancel loading requests" })
      .click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveText("Query cancelled.");
  } finally {
    held.resolve();
  }
  await retry.click();
  await expect(page.getByText("No requests yet.")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(demo + "/request?group=South");
  const count = reads;
  const submit = page.getByRole("button", { name: "Send for review" });
  await submit.click();
  const subject = page.getByRole("textbox", { name: "Request" });
  await expect(subject).toBeFocused();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(subject).toHaveCSS("background-color", "rgb(35, 35, 35)");
  await expect(submit).toHaveCSS("background-color", "rgb(227, 227, 227)");
  await expect(subject).toHaveCSS("border-top-color", "rgb(255, 156, 166)");
  await subject.fill("Correct order 1002");
  await page.getByRole("link", { name: "Reviews", exact: true }).click();
  await expect(page.getByText("No requests yet.")).toBeVisible();
  await page.goBack();
  await expect(subject).toHaveValue("Correct order 1002");
  const reviewer = page.getByRole("textbox", { name: "Reviewer" });
  await reviewer.fill("Ava");
  const payloads = [];
  const firstWrite = Promise.withResolvers();
  await page.route("**/api/reviews", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    payloads.push(req.postDataJSON());
    if (payloads.length === 1) await firstWrite.promise;
    if (payloads.length === 2) await route.fetch();
    return route.abort();
  });
  await reviewer.press("Enter");
  try {
    await expect(page.getByRole("status")).toHaveText("Saving…");
    await expect(submit).toBeDisabled();
    await expect(subject).toBeDisabled();
  } finally {
    firstWrite.resolve();
  }
  await expect(page.getByRole("alert")).toContainText(
    "Could not confirm the change",
  );
  await expect(subject).toHaveValue("Correct order 1002");
  await page.getByRole("button", { name: "Retry submission" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Saved · Correct order 1002",
  );
  await expect(subject).toHaveValue("");
  await expect(page.getByRole("status")).toHaveCSS(
    "color",
    "rgb(157, 187, 204)",
  );
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(payloads.length, 2);
  assert.deepEqual(payloads[0], payloads[1]);
  await page.unroute("**/api/reviews");
  await page.getByRole("link", { name: "View reviews" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  assert.equal(reads, count);
  const decision = { _tag: "Decide", id: payloads[0].id, status: "Approved" };
  assert.equal((await write(demo, decision)).status, 200);
  const duplicate = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/reviews"),
  );
  await page.getByRole("button", { name: "Return", exact: true }).click();
  assert.equal((await duplicate).status(), 409);
  await expect(page.getByRole("alert")).toContainText("saved first");
  await expect(page.getByRole("article")).toContainText("Approved");
  await page.reload();
  await expect(page.getByRole("article")).toContainText("Ava · Approved");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.getByRole("link", { name: "View rows · South" }).click();
  await expect(page).toHaveURL(demo + "/rows?group=South");
  await expect(part).toBeVisible();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.getByRole("link", { name: "New request" }).click();
  await subject.fill("Review the shipping address");
  await reviewer.fill("Kai");
  await submit.click();
  await expect(page.getByRole("status")).toContainText(
    "Saved · Review the shipping address",
  );
  await page.getByRole("link", { name: "View reviews" }).click();
  const decisions = [];
  await page.route("**/api/reviews", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    decisions.push(route.request().postDataJSON());
    return decisions.length === 1 ? route.abort() : route.continue();
  });
  await page.getByRole("button", { name: "Return", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approve" })).toBeDisabled();
  await page.getByRole("button", { name: "Retry decision" }).click();
  await expect(
    page.getByRole("article").filter({ hasText: "Kai" }),
  ).toContainText("Kai · Returned");
  assert.equal(decisions.length, 2);
  assert.deepEqual(decisions[0], decisions[1]);
  await page.goto(viewer + "/reviews");
  await expect(
    page.getByText("Reviews are unavailable for this account or deployment."),
  ).toBeVisible();

  const reviewApp = await serve(
    "viewer",
    cwd,
    "https://ep-test.database.us-east-2.cloud.databricks.com/api/2.0/workspace/123/rest/databricks_postgres",
  );
  const hosted = await browser.newPage();
  const signIn = (token) =>
    hosted.setExtraHTTPHeaders({
      "x-forwarded-user": token,
      "x-forwarded-access-token": token,
    });
  await signIn("requester");
  await hosted.route(
    "**/api/reviews",
    (route) => route.fulfill({ json: { tickets: [], reviewers: [] } }),
    { times: 1 },
  );
  await hosted.goto(reviewApp + "/request");
  const requestField = hosted.getByRole("textbox", { name: "Request" });
  await requestField.fill("Check amount");
  await expect(
    hosted.getByRole("combobox", { name: "Reviewer" }),
  ).toBeDisabled();
  await expect(
    hosted.getByRole("button", { name: "Send for review" }),
  ).toBeDisabled();
  await hosted.getByRole("button", { name: "Refresh reviewers" }).click();
  await expect(requestField).toHaveValue("Check amount");
  await hosted.getByRole("combobox", { name: "Reviewer" }).selectOption("Ava");
  await hosted.getByRole("button", { name: "Send for review" }).click();
  await expect(hosted.getByText("Saved · Check amount")).toBeVisible();
  await hosted.goto(reviewApp + "/reviews");
  await expect(hosted.getByText("Ava · Open")).toBeVisible();
  await expect(hosted.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await signIn("reviewer");
  await hosted.reload();
  await expect(
    hosted.getByRole("heading", { name: "Awaiting your review (1)" }),
  ).toBeVisible();
  const assignment = hosted.getByRole("article", { name: "Check amount" });
  await expect(
    assignment.getByRole("button", { name: "Approve" }),
  ).toHaveAccessibleDescription("Check amount");
});
