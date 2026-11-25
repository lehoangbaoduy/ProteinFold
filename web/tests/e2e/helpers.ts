import { expect, type Page } from "@playwright/test";

export const S1_1 = "HPHPPHHPHPPHPHHPPHPH";

/** Open the Live solver with a share link and wait until the Python runtime is ready. */
export async function openReady(page: Page, query: string): Promise<void> {
  await page.goto(`/?${query}`);
  await expect(page.locator(".pf-run-hint")).toContainText("side by side", { timeout: 120_000 });
}

export async function runToEnd(page: Page, runs: number): Promise<void> {
  await page.locator("button.pf-run").click();
  await expect(page.locator(".pf-race-progress")).toHaveText(`All ${String(runs)} runs stopped`, { timeout: 150_000 });
}
