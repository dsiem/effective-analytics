import { expect, test } from "@playwright/test";

const lightCanvas = "rgb(244, 243, 239)";
const darkCanvas = "rgb(22, 25, 30)";
const themeKey = "databricks-effect-app.theme.v1";

test.beforeEach(async ({ page }) => {
  // Theme behavior is independent of warehouse connectivity.
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 503, json: { message: "Offline theme review" } }),
  );
});

test("theme menu supports keyboard selection, navigation, persistence and prepaint", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/trips");
  const system = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(system).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await system.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio")).toHaveText([
    "Dark",
    "Light",
    "System",
  ]);
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(system).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
  await expect(
    page.getByRole("menuitemradio", { name: "System", checked: true }),
  ).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  const dark = page.getByRole("button", { name: "Theme: Dark", exact: true });
  await expect(dark).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
  await expect(page.getByLabel("Pickup start date", { exact: true })).toHaveCSS(
    "color-scheme",
    "dark",
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#16191e",
  );
  await page.getByRole("link", { name: "Trip overview", exact: true }).click();
  await expect(dark).toBeVisible();
  await page.reload();
  await expect(dark).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);

  // Stop the application bundle: the saved theme must already be set by the head script.
  await page.route("**/assets/index-*.js", (route) => route.abort());
  await page.reload();
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
});

test("the app's saved theme applies before paint and updates under the same key", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "Dark");
  }, themeKey);
  const bundle = "**/assets/index-*.js";
  await page.route(bundle, (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);

  await page.unroute(bundle);
  await page.reload();
  await page.getByRole("button", { name: "Theme: Dark", exact: true }).click();
  expect(
    await page.evaluate((key) => localStorage.getItem(key), themeKey),
  ).toBe("Dark");
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Theme: Light", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), themeKey))
    .toBe("Light");

  await page.route(bundle, (route) => route.abort());
  await page.reload();
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await page.unroute(bundle);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Theme: Light", exact: true }),
  ).toBeVisible();
});

test("System follows appearance changes while explicit choices override them", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/genie");
  const system = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(system).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await system.click();
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(
    page.getByRole("button", { name: "Theme: Light", exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", lightCanvas);
  await page.reload();
  await page.getByRole("button", { name: "Theme: Light", exact: true }).click();
  await page
    .getByRole("menuitemradio", { name: "System", exact: true })
    .click();
  await expect(system).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("background-color", darkCanvas);
});

for (const storage of ["invalid", "blocked"] as const) {
  test(`${storage} storage falls back to System and still permits switching`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(
      ({ storage, themeKey }) => {
        if (storage === "invalid") localStorage.setItem(themeKey, "invalid");
        else {
          for (const method of ["getItem", "setItem"]) {
            Object.defineProperty(Storage.prototype, method, {
              value: () => {
                throw new Error("Storage blocked");
              },
            });
          }
        }
      },
      { storage, themeKey },
    );
    await page.goto("/");
    await page
      .getByRole("button", { name: "Theme: System", exact: true })
      .click();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      darkCanvas,
    );
    await page
      .getByRole("menuitemradio", { name: "Light", exact: true })
      .click();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      lightCanvas,
    );
  });
}

test("Appearance is one compact icon beside the profile and in the collapsed sidebar", async ({
  page,
}) => {
  await page.route("**/api/me", (route) =>
    route.fulfill({
      json: { name: "Avery Morgan", email: "avery.morgan@example.com" },
    }),
  );
  await page.goto("/trips");
  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  const theme = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  const profile = sidebar.getByRole("button", {
    name: "Signed in as Avery Morgan",
  });
  await expect(theme).toHaveCount(1);
  await expect(
    sidebar.getByRole("button", { name: "Theme: System" }),
  ).toHaveText("");
  await expect(theme).toHaveAttribute("title", "Appearance: System");
  await expect(profile).toBeVisible();
  const profileBox = (await profile.boundingBox())!;
  const themeBox = (await theme.boundingBox())!;
  expect(themeBox.width).toBe(40);
  expect(themeBox.x).toBeGreaterThanOrEqual(profileBox.x + profileBox.width);
  expect(themeBox.y).toBeGreaterThanOrEqual(profileBox.y);
  expect(themeBox.y + themeBox.height).toBeLessThanOrEqual(
    profileBox.y + profileBox.height,
  );
  await page
    .getByRole("button", { name: "Collapse sidebar", exact: true })
    .click();
  await expect(theme).toBeVisible();
  expect((await theme.boundingBox())?.width).toBe(40);
  await theme.click();
  await expect(page.getByRole("menu")).toBeFocused();
  const sidebarBox = (await sidebar.boundingBox())!;
  const menu = await page.getByRole("menu").boundingBox();
  expect(menu?.x).toBeGreaterThan(sidebarBox.x + sidebarBox.width);
  await page.keyboard.press("Escape");
  await expect(theme).toBeFocused();
});

test("mobile Appearance menu closes before the navigation drawer and survives resizing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/trips");
  const opener = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "Sidebar", exact: true });
  const theme = page.getByRole("button", {
    name: "Theme: System",
    exact: true,
  });
  await expect(theme).toHaveText("");
  expect((await theme.boundingBox())?.width).toBe(44);
  await theme.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeFocused();
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(320);
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  const dark = page.getByRole("button", { name: "Theme: Dark", exact: true });
  await expect(dark).toBeFocused();
  await expect(drawer.getByRole("navigation")).toBeVisible();
  await dark.click();
  await expect(page.getByRole("menu")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).not.toBeVisible();
  await expect(drawer.getByRole("navigation")).toBeVisible();
  await expect(dark).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(page.getByRole("menu")).not.toBeVisible();
  await dark.click();
  await expect(page.getByRole("menu")).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("menu")).not.toBeVisible();
  await opener.click();
  await expect(dark).toBeVisible();
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .click();
  await expect(opener).toBeFocused();
});
