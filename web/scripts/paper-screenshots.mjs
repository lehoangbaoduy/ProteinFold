// Paper figures from the REAL web page (production build): nothing is drawn by hand.
//   1. web_live_race.png      the live solver racing GA, ACO, PSO and GWO on S1-7 (2D, Standard,
//                             seed 12345) after all four runs finished
//   2. web_results_overview.png  the Paper results overview of every 2D benchmark
// Runs are deterministic (fixed seed), so re-running the script gives the same folds and energies.
//
// Usage (from web/, with the build served, e.g. `npx vite preview`):
//   node scripts/paper-screenshots.mjs [base-url] [output-dir]   (default ../paper/figures)
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:4173/";
const out = process.argv[3] ?? "../paper/figures";
const S1_7 = "PPHHHPHHHHHHHHPPPHHHHHHHHHHPHPPPHHHHHHHHHHHHPPPPHHHHHHPHHPHP"; // data/benchmarks.json

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await page.emulateMedia({ reducedMotion: "reduce" }); // final drawings, no animation frames
try {
  await page.goto(`${base}?seq=${S1_7}&dims=2&algs=GA,ACO,PSO,GWO&effort=Standard&seed=12345`);
  await page.locator(".pf-run-hint").filter({ hasText: "side by side" }).waitFor({ timeout: 120_000 });
  await page.locator("button.pf-run").click();
  await page.locator(".pf-race-progress").filter({ hasText: "All 4 runs stopped" }).waitFor({ timeout: 900_000 });
  await page.locator(".pf-panel-grid").first().screenshot({ path: join(out, "web_live_race.png") });

  await page.getByRole("link", { name: "Paper results" }).click();
  await page.locator(".pf-res-overview .pf-gap").waitFor({ timeout: 30_000 });
  await page.locator(".pf-res-overview").screenshot({ path: join(out, "web_results_overview.png") });
  console.log(`screenshots written to ${out}`);
} finally {
  await browser.close();
}
