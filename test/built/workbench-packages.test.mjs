import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cp,
  copyFile,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { build, preview } from "vite";

async function openConsumer(t, root, configFile = false) {
  const config = { root, configFile, logLevel: "error" };
  await build(config);
  const server = await preview({
    ...config,
    preview: { host: "127.0.0.1", port: 0 },
  });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const url = server.resolvedUrls.local[0];
  await page.goto(url);
  return { page, url };
}

test("external applications can use the packed workbench modules", async (t) => {
  const consumer = await mkdtemp(join(tmpdir(), "workbench-consumer-"));
  t.after(() => rm(consumer, { recursive: true, force: true }));
  // Use the completed build while the server smoke test reads the same files.
  for (const name of ["workbench-core", "workbench-ui"]) {
    execFileSync("pnpm", [
      "--filter",
      "@dsiem/" + name,
      "pack",
      "--ignore-scripts",
      "--out",
      join(consumer, name + ".tgz"),
    ]);
  }
  await cp(new URL("./browser/", import.meta.url), consumer, {
    recursive: true,
  });
  await writeFile(
    join(consumer, "pnpm-workspace.yaml"),
    'overrides:\n  "@dsiem/workbench-core": file:./workbench-core.tgz\n',
  );
  execFileSync("pnpm", ["install", "--strict-peer-dependencies"], {
    cwd: consumer,
    stdio: "inherit",
  });
  await t.test("runs the packed report in Node", async () => {
    await copyFile(
      new URL("./external-report.mjs", import.meta.url),
      join(consumer, "app.mjs"),
    );
    const result = execFileSync(process.execPath, ["app.mjs"], {
      cwd: consumer,
      encoding: "utf8",
    });
    assert.deepEqual(JSON.parse(result), { category: "bulk", remaining: 20 });
  });

  await t.test(
    "typechecks, bundles and submits a run in the browser",
    async (t) => {
      execFileSync(resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], {
        cwd: consumer,
        stdio: "inherit",
      });

      const { page, url } = await openConsumer(t, consumer);
      const hostCard = page.locator("#host-card");
      await expect(hostCard).toHaveCSS(
        "background-color",
        "rgb(255, 105, 180)",
      );
      await expect(hostCard).toHaveCSS("border-top-width", "0px");
      const hostTabs = page.locator("#host-tabs");
      await expect(hostTabs).toHaveCSS("display", "block");
      await expect(hostTabs.getByText("Host tab")).toHaveCSS(
        "font-weight",
        "400",
      );
      const card = page.locator('[data-slot="card"]').first();
      await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(card).toHaveCSS("border-top-color", "rgb(233, 232, 229)");
      const workbench = page.locator("#app");
      await workbench.evaluate((root) =>
        root.setAttribute("data-workbench", "dark"),
      );
      await expect(card).toHaveCSS("background-color", "rgb(35, 35, 35)");
      await expect(card).toHaveCSS("border-top-color", "rgb(48, 48, 48)");
      await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
      await expect(hostCard).toHaveCSS(
        "background-color",
        "rgb(255, 105, 180)",
      );
      await page.getByLabel("Category").focus();
      await page.keyboard.press("Tab");
      const submit = page.getByRole("button", { name: "Start run" });
      await expect(submit).toBeFocused();
      await expect(submit).toHaveCSS("outline-color", "rgb(121, 164, 255)");
      await expect(submit).toHaveCSS("outline-style", "solid");
      await page.getByRole("link", { name: "Warehouse stock" }).click();
      await expect(page.getByText("stock: 20 units (bulk)")).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Warehouse stock" }),
      ).toBeVisible();

      const category = page.getByLabel("Category");
      const failedRequestId = async () => {
        const failure = await page.getByRole("alert").innerText();
        const id = /^Request ([a-f0-9-]{36}) failed$/.exec(failure)?.[1];
        assert.ok(id, failure);
        return id;
      };
      await category.fill("bulk");
      await submit.click();
      const id = await failedRequestId();

      await submit.click();
      const firstRun = url + "runs/bulk-" + id;
      await expect(page).toHaveURL(firstRun);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(submit).toBeEnabled();

      await submit.click();
      await expect(page).not.toHaveURL(firstRun);
      assert.match(
        new URL(page.url()).pathname,
        /^\/runs\/bulk-[a-f0-9-]{36}$/,
      );

      const previousRun = page.url();
      await category.fill("boxed");
      await submit.click();
      const boxedId = await failedRequestId();
      await category.fill("bulk");
      await expect(page.getByRole("alert")).toHaveCount(0);
      await submit.click();
      await expect(page).not.toHaveURL(previousRun);
      const edited = new URL(page.url()).pathname;
      assert.match(edited, /^\/runs\/bulk-[a-f0-9-]{36}$/);
      assert.notEqual(edited, "/runs/bulk-" + boxedId);
      await category.fill("boxed");
      await submit.click();
      await expect(page).toHaveURL(url + "runs/boxed-" + boxedId);
      await expect(
        page.getByText(`boxed-${boxedId}: 20 units (bulk)`),
      ).toBeVisible();
    },
  );

  await t.test(
    "Tailwind compiles the packed Workbench controls and app utilities",
    async (t) => {
      const tailwindConsumer = join(consumer, "tailwind");
      await cp(
        new URL("./tailwind-browser/", import.meta.url),
        tailwindConsumer,
        {
          recursive: true,
        },
      );
      await Promise.all(
        [
          "workbench-core.tgz",
          "workbench-ui.tgz",
          "pnpm-workspace.yaml",
          "tsconfig.json",
        ].map((name) =>
          copyFile(join(consumer, name), join(tailwindConsumer, name)),
        ),
      );
      const manifest = JSON.parse(
        await readFile(join(consumer, "package.json"), "utf8"),
      );
      const { dependencies } = JSON.parse(
        await readFile(new URL("../../package.json", import.meta.url), "utf8"),
      );
      await writeFile(
        join(tailwindConsumer, "package.json"),
        JSON.stringify({
          ...manifest,
          devDependencies: {
            "@tailwindcss/vite": dependencies["@tailwindcss/vite"],
            tailwindcss: dependencies.tailwindcss,
            vite: dependencies.vite,
          },
        }),
      );
      execFileSync("pnpm", ["install", "--strict-peer-dependencies"], {
        cwd: tailwindConsumer,
        stdio: "inherit",
      });
      execFileSync(resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], {
        cwd: tailwindConsumer,
        stdio: "inherit",
      });
      const { page } = await openConsumer(
        t,
        tailwindConsumer,
        join(tailwindConsumer, "vite.config.mjs"),
      );
      await expect(page.getByText("Inventory workspace")).toHaveCSS(
        "padding-top",
        "28px",
      );
      const form = page.getByRole("form", { name: "Inventory filters" });
      const open = form.getByRole("radio", { name: "Open" });
      const closed = form.getByRole("radio", { name: "Closed" });
      await expect(open).toHaveCSS("background-color", "rgb(35, 35, 35)");
      await open.press("ArrowRight");
      await expect(closed).toBeChecked();
      await expect(closed).toHaveCSS("background-color", "rgb(35, 35, 35)");
      await expect(open).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

      const bin = form.getByRole("textbox", { name: "Storage bin" });
      await bin.fill("A1");
      await expect(bin).toHaveValue("A1");
      const trigger = form.getByRole("button", { name: "Choose stock date" });
      await trigger.press("Enter");
      const calendar = page.getByRole("dialog", { name: "Choose stock date" });
      await expect(calendar).toHaveCSS("background-color", "rgb(35, 35, 35)");
      await expect(calendar).toHaveCSS("color-scheme", "dark");
      const firstDay = calendar.getByRole("button", { name: /March 15, 2026/ });
      await expect(firstDay).toBeFocused();
      await firstDay.press("ArrowLeft");
      await expect(firstDay).toBeFocused();
      await firstDay.press("ArrowRight");
      const nextDay = calendar.getByRole("button", { name: /March 16, 2026/ });
      await expect(nextDay).toBeFocused();
      await nextDay.press("Enter");
      await expect(
        form.getByRole("textbox", { name: "Stock date" }),
      ).toHaveValue("2026-03-16");
      await expect(calendar).toHaveCount(0);
      await trigger.press("Enter");
      await expect(nextDay).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    },
  );
});
