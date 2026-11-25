// T5.14: the site works without internet access when served from localhost: every request to
// any other host is blocked, and a full run still loads Python, numpy and the solver and finishes.
import { expect, test } from "@playwright/test";

import { S1_1, openReady, runToEnd } from "./helpers";

test("runs with every non-localhost request blocked", async ({ page }) => {
  const blocked: string[] = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.protocol === "data:" || url.protocol === "blob:") await route.continue();
    else {
      blocked.push(url.href);
      await route.abort();
    }
  });
  await openReady(page, `seq=${S1_1}&dims=2,3&algs=ACO&effort=Quick&seed=5`);
  await runToEnd(page, 2);
  await expect(page.locator("#panel-ACO-2d .pf-energy-value")).not.toHaveText("NA");
  expect(blocked).toEqual([]);
});
