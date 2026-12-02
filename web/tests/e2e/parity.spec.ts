// T5.12: the browser (Pyodide in workers, production build) reproduces the native Python
// results exactly for the jobs the Live solver builds (fixture made by hpfold.webjob natively).
import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { S1_1, openReady, runToEnd } from "./helpers";

interface Expected { best_energy: number; best_moves: string; evaluations: number }
// eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repo-relative URL, no user input
const fixture = JSON.parse(readFileSync(new URL("../../../tests/fixtures/web_parity_s1-1.json", import.meta.url), "utf8")) as {
  sequence: string;
  runs: Record<string, Expected>;
};

const minus = (e: number): string => (e < 0 ? `−${String(-e)}` : String(e));

test("eight browser runs equal the native runs (energy, move string, evaluations)", async ({ page }) => {
  expect(fixture.sequence).toBe(S1_1);
  await openReady(page, `seq=${S1_1}&dims=2,3&algs=GA,ACO,PSO,GWO&effort=Standard&seed=12345`);
  await runToEnd(page, 8);
  for (const [id, want] of Object.entries(fixture.runs)) {
    const panel = page.locator(`#panel-${id}`);
    await expect(panel.locator(".pf-energy-value")).toHaveText(minus(want.best_energy));
    await expect(panel.locator(".pf-metrics .pf-moves")).toHaveText(want.best_moves);
    await expect(panel.locator(".pf-progress-text")).toContainText(`${want.evaluations.toLocaleString("en-US")} / 5,000 evaluations`);
  }
});
