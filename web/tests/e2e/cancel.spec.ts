// E13: Cancel mid-run terminates the workers and keeps each panel's best fold so far, labelled
// "Cancelled"; the page can start a new run afterwards.
import { expect, test } from "@playwright/test";

import { openReady } from "./helpers";

// S1-10 (n = 100), from data/benchmarks.json: long enough that a Thorough ACO run is still going.
const S1_10 = "PPPHHPPHHHHPPHHHPHHPHHPHHHHPPPPPPPPHHHHHHPPHHHHHHPPPPPPPPPHPHHPHHHHHHHHHHHPPHHHPHHPHPPHPHHHPPPPPPHHH";

test("cancel keeps the best fold so far and labels the panel", async ({ page }) => {
  await openReady(page, `seq=${S1_10}&dims=2&algs=ACO&effort=Thorough&seed=7`);
  await page.locator("button.pf-run").click();
  const panel = page.locator("#panel-ACO-2d");
  await expect(panel.locator(".pf-energy-value")).not.toHaveText("NA", { timeout: 60_000 }); // a frame arrived
  await page.locator("button.pf-cancel").click();

  await expect(panel.locator(".pf-cancel-tag")).toContainText("Cancelled", { timeout: 10_000 });
  await expect(panel.locator(".pf-energy-value")).not.toHaveText("NA"); // last frame kept, never 0 or blank
  await expect(page.locator(".pf-race-progress")).toHaveText("All 1 runs stopped");
  await expect(page.locator("button.pf-run")).toBeEnabled({ timeout: 60_000 }); // a fresh pool is warming up
});
