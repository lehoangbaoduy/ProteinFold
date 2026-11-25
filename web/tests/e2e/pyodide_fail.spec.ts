// E14: if the Python runtime cannot be downloaded, the Live solver says so clearly (with a retry),
// and the Paper results tab still works, because it needs only the static JSON data.
import { expect, test } from "@playwright/test";

test("a failed runtime download shows a clear error and leaves the paper results usable", async ({ page }) => {
  await page.route("**/pyodide/**", (route) => route.abort());
  await page.goto("/");
  const failed = page.locator(".pf-failed");
  await expect(failed).toHaveAttribute("role", "alert", { timeout: 60_000 });
  await expect(failed.locator("h2")).toHaveText("The solver could not be loaded");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator("button.pf-run")).toBeDisabled();

  await page.getByRole("link", { name: "Paper results" }).click();
  await expect(page).toHaveURL(/#results$/);
  await expect(page.locator(".pf-results-table").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".pf-results-table").first()).toContainText("S1-1");
});
