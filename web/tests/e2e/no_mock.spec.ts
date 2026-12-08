// T5.13: the shipped page shows only real data. Every request stays on this site and goes to
// the app, the exported data files or the self-hosted runtime; no prototype or sample data ships.
import { readdirSync, readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { S1_1, openReady, runToEnd } from "./helpers";

const ALLOWED = [/^\/$/, /^\/\?/, /^\/index\.html$/, /^\/assets\//, /^\/data\/[A-Za-z_0-9/.-]+\.json$/, /^\/pyodide\//, /^\/py\/hpfold\.zip$/, /^\/favicon\.svg$/];
const FORBIDDEN = ["Simulated in this prototype", "pfDemo", "pfSet", "Fold from the paper's example run", "lorem ipsum", "TODO", "placeholder data"];

test("all requests are same-origin and to known real resources", async ({ page, baseURL }) => {
  const seen: string[] = [];
  page.on("request", (r) => seen.push(r.url()));
  await openReady(page, `seq=${S1_1}&dims=2&algs=GA&effort=Quick&seed=1`);
  await runToEnd(page, 1);
  await page.goto("/#results");
  await expect(page.getByText("Replay: the race on S1-7")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".pf-replay .pf-panel")).toHaveCount(4, { timeout: 30_000 }); // GA, ACO, PSO, GWO loaded (D56)
  const origin = new URL(baseURL ?? "").origin;
  for (const url of seen) {
    if (url.startsWith("data:") || url.startsWith("blob:")) continue;
    const u = new URL(url);
    expect(u.origin, url).toBe(origin);
    expect(ALLOWED.some((re) => re.test(u.pathname + (u.pathname === "/" ? u.search : ""))), url).toBe(true);
  }
  for (const word of FORBIDDEN) expect(await page.locator("body").innerText()).not.toContain(word);
});

test("the built bundle contains no prototype simulation or sample data", () => {
  const dir = new URL("../../dist/assets/", import.meta.url);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repo-relative URL, no user input
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".js") || f.endsWith(".css"))) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- a file name listed from our own dist/
    const text = readFileSync(new URL(name, dir), "utf8");
    for (const word of ["Simulated in this prototype", "pfDemo", "pfSet", "Fold from the paper's example run", "lorem ipsum"]) {
      expect(text.includes(word), `${name} contains "${word}"`).toBe(false);
    }
  }
});
