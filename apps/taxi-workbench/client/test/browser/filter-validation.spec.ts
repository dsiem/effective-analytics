import { expect, test } from "@playwright/test";

test("navigation preserves invalid filters until corrected and Apply can repair them", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route("**/api/overview**", (route) => {
    requests.push(route.request().url());
    return route.continue();
  });
  await page.goto("/trips?zip=invalid");
  await expect(
    page.getByRole("heading", { name: "Invalid Explore filters" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Trip overview", exact: true }).click();
  await expect(page).toHaveURL("/?zip=invalid");
  await expect(
    page.getByRole("heading", { name: "Invalid Explore filters" }),
  ).toBeVisible();
  expect(requests).toEqual([]);
  const zip = page.getByRole("textbox", {
    name: "Pickup ZIP code",
    exact: true,
  });
  await expect(zip).toHaveAttribute("aria-invalid", "true");
  await expect(zip).toHaveAccessibleDescription("Enter a five-digit ZIP code.");
  await zip.fill("123");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(zip).toHaveAccessibleDescription("Enter a five-digit ZIP code.");
  await expect(
    page.getByRole("form", { name: "Filters" }).getByRole("alert"),
  ).toBeVisible();
  await zip.fill("10001");
  await expect(zip).not.toHaveAttribute("aria-invalid", "true");
  await expect(zip).toHaveAccessibleDescription("");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL("/?zip=10001");
  await expect.poll(() => requests.length).toBe(1);
  expect(new URL(requests[0] ?? "").searchParams.get("zip")).toBe("10001");
});
