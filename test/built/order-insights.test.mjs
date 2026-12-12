import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { launch } from "../../apps/order-insights/test/launch.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";

const app = resolve("apps/order-insights");

test(
  "the built demo preserves selections, recovers from bad dates and resets on mobile",
  { timeout: 30000 },
  async (t) => {
    const url = await launch(t, app, ["dist/src/local.js", "--demo"], {
      ORDER_SOURCE: "databricks",
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ javaScriptEnabled: false });
    page.setDefaultTimeout(4000);
    await page.goto(url);
    const total = page.getByRole("heading", { level: 2 });
    await expect(total).toHaveText("71 orders");
    await page
      .getByRole("combobox", { name: "Status" })
      .selectOption({ label: "Open" });
    const apply = page.getByRole("button", { name: "Apply filters" });
    await apply.click();
    await expect(total).toHaveText("18 orders");
    assert.equal(new URL(page.url()).searchParams.get("status"), "O");
    await page.reload();
    await expect(page.getByRole("row", { name: /Urgent/ })).toContainText("2");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("link", { name: "All statuses" }).click();
    await page.getByRole("link", { name: "Fulfilled", exact: true }).click();
    await expect(total).toHaveText("37 orders");
    const invalid = await page.goto(
      url + "/?from=1993-02-01&to=1993-05-01&status=X",
    );
    assert.equal(invalid.status(), 400);
    await expect(page.getByLabel("From")).toHaveValue("1993-02-01");
    await expect(page.getByLabel("Through")).toHaveValue("1993-05-01");
    await expect(page.getByRole("combobox")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await page.getByLabel("From").fill("1996-01-01");
    await apply.click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("From")).toHaveValue("1996-01-01");
    await page.getByLabel("Through").fill("1996-01-02");
    await apply.click();
    await expect(page.getByText(/No matching orders/)).toBeVisible();
    await page.getByRole("link", { name: "Reset" }).click();
    await expect(total).toHaveText("71 orders");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  },
);

test(
  "an exported project installs, tests and stages without the workspace",
  { timeout: 90000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "starter-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const cwd = join(dir, "my-report");
    const args = ["scripts/create-app.mjs", cwd];
    execFileSync(process.execPath, args);
    const retry = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(retry.status, 1);
    assert.match(retry.stderr, /already exists/);
    execFileSync("pnpm", ["install", "--strict-peer-dependencies"], {
      cwd,
      stdio: "inherit",
    });
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    execFileSync("pnpm", ["run", "stage"], { cwd, env, stdio: "inherit" });
    const url = await launch(t, cwd, [
      "--import",
      "tsx",
      "src/local.ts",
      "--demo",
    ]);
    assert.match(await (await fetch(url + "/?status=O")).text(), /<b>18<\/b>/);
  },
);
