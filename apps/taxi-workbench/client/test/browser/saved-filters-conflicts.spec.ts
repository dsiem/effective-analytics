import { savedFilterAction } from "./saved-filter-action";
import { settledFormDialog } from "./form-dialog";
import { expect, test, type Request } from "@playwright/test";
import type {
  SavedFilter,
  SavedFilterInput,
} from "@effective-analytics/taxi-contracts/saved-filters";

const original: SavedFilter = {
  id: "472a6613-2337-4af1-a416-e9b6b61064dd",
  title: "Shared finding",
  body: "Original body",
  filters: { zip: "10001" },
  pinned: false,
  version: 1,
  visibility: "shared",
  author: null,
  is_owner: true,
  created_at: "2026-11-13T10:00:00Z",
  updated_at: "2026-11-13T10:00:00Z",
};

for (const removed of [false, true]) {
  test(`a ${removed ? "deleted" : "changed"} saved filter rejects a stale draft and keeps it in the editor`, async ({
    page,
  }) => {
    let current: SavedFilter | null = original;
    let submitted: unknown;
    let releaseSave = () => {};
    const pendingSave = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await page.route("**/api/saved-filters", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: { rows: current ? [current] : [], nextCursor: null },
        });
      submitted = route.request().postDataJSON();
      await pendingSave;
      return route.fulfill({
        status: removed ? 404 : 409,
        json: {
          error: {
            code: removed ? "saved_filter_not_found" : "saved_filter_conflict",
            message: removed
              ? "These saved filters have been removed."
              : "These filters changed while you were editing. Reopen them to load the latest version before trying again.",
          },
        },
      });
    });
    await page.goto("/trips");
    await page
      .getByRole("button", { name: "Saved filters", exact: true })
      .click();
    await savedFilterAction(page, "Shared finding", "Edit");
    const dialog = await settledFormDialog(page, "Edit saved filters");
    await expect(
      dialog.getByRole("textbox", { name: "Filter name" }),
    ).toBeFocused();
    await expect(dialog.getByRole("radio", { name: "Shared" })).toBeChecked();
    await dialog
      .getByRole("textbox", { name: "Finding (optional)" })
      .fill("My unsaved draft");
    current = removed
      ? null
      : { ...original, body: "Another editor's content", version: 2 };
    await dialog
      .getByRole("button", { name: "Save filters", exact: true })
      .click();
    const title = dialog.getByRole("textbox", { name: "Filter name" });
    const finding = dialog.getByRole("textbox", { name: "Finding (optional)" });
    try {
      await expect(title).not.toBeEditable();
      await expect(finding).not.toBeEditable();
    } finally {
      releaseSave();
    }
    await expect(dialog.getByRole("alert")).toContainText(
      removed ? "removed" : "changed",
    );
    await expect(title).toBeEditable();
    await expect(finding).toBeEditable();
    await expect(finding).toHaveValue("My unsaved draft");
    expect(submitted).toEqual({
      id: original.id,
      title: original.title,
      body: "My unsaved draft",
      filters: original.filters,
      visibility: "shared",
      version: 1,
    });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    if (!removed) {
      await savedFilterAction(page, "Shared finding", "Edit");
      await expect(
        dialog.getByRole("textbox", { name: "Finding (optional)" }),
      ).toHaveValue("Another editor's content");
    } else {
      await expect(
        page.getByRole("heading", { name: "No saved filters" }),
      ).toBeVisible();
    }
  });
}

test("pinning sends only the pin and version, preserving newer saved filter content", async ({
  page,
}) => {
  let current = original;
  let payload: unknown;
  await page.route("**/api/saved-filters", (route) =>
    route.fulfill({ json: { rows: [current], nextCursor: null } }),
  );
  await page.route(`**/api/saved-filters/${original.id}/pin`, (route) => {
    expect(route.request().method()).toBe("PATCH");
    payload = route.request().postDataJSON();
    current = { ...current, pinned: true, version: 2 };
    return route.fulfill({ json: current });
  });
  await page.goto("/trips");
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Pin Shared finding", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Unpin Shared finding", exact: true }),
  ).toBeVisible();
  expect(payload).toEqual({ pinned: true, version: 1 });
  await expect(page.getByText(original.body, { exact: true })).toBeVisible();
});

for (const outcome of ["accepted", "unconfirmed"] as const) {
  test(`an ${outcome} save settles while Explore is closed`, async ({
    page,
  }) => {
    const attempts: SavedFilterInput[] = [];
    let releaseSave = () => {};
    const pending = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await page.route("**/api/saved-filters", async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { rows: [], nextCursor: null } });
      const draft = route.request().postDataJSON();
      attempts.push(draft);
      if (attempts.length === 1) {
        await pending;
        if (outcome === "unconfirmed") return route.abort("failed");
      }
      return route.fulfill({ json: { ...original, ...draft, version: 1 } });
    });
    await page.goto("/analysis");
    await page.getByRole("link", { name: "Records" }).click();
    await page.getByLabel("Pickup ZIP code").fill("10001");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/zip=10001/);
    await page
      .getByRole("button", { name: "Save filters", exact: true })
      .click();
    const dialog = await settledFormDialog(page, "Name these filters");
    const title = dialog.getByRole("textbox", { name: "Filter name" });
    const body = dialog.getByRole("textbox", { name: "Finding (optional)" });
    const save = dialog.getByRole("button", {
      name: "Save filters",
      exact: true,
    });
    await title.fill("Morning pickups");
    await body.fill("Compare this ZIP next week");
    await save.click();
    try {
      await expect.poll(() => attempts.length).toBe(1);
      await page.goBack();
      await page.goBack();
      await expect(page).toHaveURL(/\/analysis$/);
      await expect(dialog).toBeHidden();
      const isSave = (request: Request) =>
        request.method() === "PUT" &&
        new URL(request.url()).pathname === "/api/saved-filters";
      const settled =
        outcome === "accepted"
          ? page.waitForEvent("requestfinished", isSave)
          : page.waitForEvent("requestfailed", isSave);
      releaseSave();
      await settled;
    } finally {
      releaseSave();
    }
    await page.goForward();
    await page.goForward();
    if (outcome === "unconfirmed") {
      await expect(dialog.getByRole("alert")).toBeVisible();
      await expect(title).toHaveValue("Morning pickups");
      await expect(body).toHaveValue("Compare this ZIP next week");
      await save.click();
    }
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText("Saved “Morning pickups”", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Saved filters", exact: true }),
    ).toContainText("Morning pickups");
    expect(attempts).toHaveLength(outcome === "accepted" ? 1 : 2);
    expect(attempts[0]).toMatchObject({
      id: expect.any(String),
      filters: { zip: "10001" },
    });
    if (outcome === "unconfirmed") expect(attempts[1]).toEqual(attempts[0]);
  });
}

test("a reader can save an independent private copy of a shared filter", async ({
  page,
}) => {
  const source = { ...original, is_owner: false, pinned: true };
  const rows: SavedFilter[] = [source];
  const saves: SavedFilterInput[] = [];
  await page.route("**/api/saved-filters", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { rows, nextCursor: null } });
    const draft: SavedFilterInput = route.request().postDataJSON();
    saves.push(draft);
    const copy = { ...original, ...draft, version: 1 };
    rows.push(copy);
    return route.fulfill({ json: copy });
  });
  await page.goto("/trips?zip=11430");
  await page
    .getByRole("button", { name: "Saved filters", exact: true })
    .click();
  const more = page.getByRole("button", {
    name: "More actions for Shared finding",
  });
  await expect(page.getByRole("img", { name: "Pinned" })).toBeVisible();
  await more.click();
  await expect(
    page.getByRole("button", { name: /^(Unpin|Pin) Shared finding$/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("menuitem")).toHaveText(["Save a copy"]);
  const copy = page.getByRole("menuitem", { name: "Save a copy" });
  await copy.click();
  const editor = await settledFormDialog(page, "Save a copy");
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  expect(saves).toHaveLength(0);
  await more.click();
  await copy.click();
  const title = editor.getByRole("textbox", { name: "Filter name" });
  await expect(title).toHaveValue("Copy of Shared finding");
  await expect(editor.getByRole("radio", { name: "Private" })).toBeChecked();
  await expect(editor.getByLabel("Finding (optional)")).toHaveValue(
    original.body,
  );
  await title.fill("My finding");
  await editor.getByRole("button", { name: "Save filters" }).click();
  await expect(editor).toBeHidden();
  expect(saves).toEqual([
    {
      id: expect.any(String),
      title: "My finding",
      body: original.body,
      filters: original.filters,
      visibility: "private",
      version: null,
    },
  ]);
  expect(saves[0]?.id).not.toBe(source.id);
  await expect(more).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Pin My finding" }),
  ).toBeVisible();
});
