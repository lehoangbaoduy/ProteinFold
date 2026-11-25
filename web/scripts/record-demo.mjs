// T6.3: record the live-demo fallback video (paper/talk/demo.webm) from the REAL page.
// Nothing is simulated: the browser loads the self-hosted Python runtime and races GA, ACO and PSO
// on S1-7 (n = 60) in 2D and 3D (seed 12345, Standard effort), long enough to watch the search,
// then shows a replay on the Paper results tab.
//
// Usage (from web/, so @playwright/test resolves; the production build served, e.g. `npx vite preview`):
//   node scripts/record-demo.mjs [base-url] [output.webm]   (e.g. ../paper/talk/demo.webm)
import { rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:4173/";
const output = process.argv[3] ?? "../paper/talk/demo.webm";
const S1_7 = "PPHHHPHHHHHHHHPPPHHHHHHHHHHPHPPPHHHHHHHHHHHHPPPPHHHHHHPHHPHP"; // data/benchmarks.json
const size = { width: 1440, height: 900 };
const pause = (page, ms) => page.waitForTimeout(ms);

const browser = await chromium.launch();
const videoDir = join(dirname(output), ".video-tmp");
const context = await browser.newContext({ viewport: size, recordVideo: { dir: videoDir, size } });
const page = await context.newPage();
try {
  await page.goto(`${base}?seq=${S1_7}&dims=2,3&algs=GA,ACO,PSO&effort=Standard&seed=12345`);
  await page.locator(".pf-run-hint").filter({ hasText: "side by side" }).waitFor({ timeout: 120_000 });
  await pause(page, 2500);
  await page.locator("button.pf-run").click();
  await pause(page, 1500);
  // Bring "The race" to the top so the live energies and folds fill the frame while it runs.
  await page.getByRole("heading", { name: "The race" }).evaluate((h) => h.scrollIntoView({ block: "start", behavior: "smooth" }));
  await page.locator(".pf-race-progress").filter({ hasText: "All 6 runs stopped" }).waitFor({ timeout: 400_000 });
  await pause(page, 2000);
  await page.mouse.wheel(0, 900);
  await pause(page, 2500);
  await page.mouse.wheel(0, 900);
  await pause(page, 2500);

  await page.getByRole("link", { name: "Paper results" }).click();
  await page.locator(".pf-results-table").first().waitFor({ timeout: 30_000 });
  await pause(page, 2500);
  const play = page.locator("button.pf-play").first();
  await play.scrollIntoViewIfNeeded();
  await play.click();
  await pause(page, 8000);
} finally {
  const video = page.video();
  await context.close();
  await browser.close();
  if (video) {
    await rename(await video.path(), output);
    console.log(`demo video written to ${output}`);
  }
  await rm(videoDir, { recursive: true, force: true });
}
