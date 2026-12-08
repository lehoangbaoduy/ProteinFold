// @vitest-environment happy-dom
// Paper results as one central view (spec PFOLD-DOM-024): lattice switch, all-benchmark overview,
// synchronized replay. Uses the REAL exported files in web/public/data.
import { describe, expect, it, vi } from "vitest";

import benchmarksJson from "../../public/data/benchmarks.json";
import summaryJson from "../../public/data/summary.json";
import { parseBenchmarks } from "../solver/options";
import { frameAtEvals, overviewRows, parseIndex, parseSummary, parseTrace, STUDIES, summaryExperiment } from "./results";
import { gapChart, mountResults } from "./view";

const files: Record<string, unknown> = import.meta.glob("../../public/data/**/*.json", { eager: true, import: "default" });
const fromDisk = (path: string): unknown => {
  const value = files[`../../public/data/${path}`];
  if (value === undefined) throw new Error(`no exported file ${path}`);
  return value;
};
const benchmarks = parseBenchmarks(benchmarksJson) ?? [];
const summary = parseSummary(summaryJson);
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await new Promise((r) => setTimeout(r, 0));
};
const [study2d, study3d] = STUDIES;

async function mounted(fetchJson = (p: string) => Promise.resolve(fromDisk(p))): Promise<HTMLElement> {
  const node = mountResults(fetchJson, benchmarks);
  document.body.replaceChildren(node);
  await flush();
  return node;
}
const texts = (node: ParentNode, sel: string): string[] => [...node.querySelectorAll(sel)].map((n) => n.textContent);
const click = async (node: Element | null | undefined): Promise<void> => {
  if (!(node instanceof HTMLElement)) throw new Error("nothing to click");
  node.click();
  await flush();
};
const button = (root: ParentNode, sel: string, text: string): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>(sel)].find((b) => b.textContent.includes(text));

describe("overview models", () => {
  it("uses the merged four-method studies (GWO in the paper, decision D56)", () => {
    if (!study2d || !study3d) throw new Error("studies");
    expect(summaryExperiment(summary, study2d)).toBe("study_2d");
    expect(summaryExperiment(summary, study3d)).toBe("study_3d");
    expect(study2d.traces).toEqual(["main_2d", "gwo_2d"]); // ACO-LS removed from the site (spec PFOLD-DOM-028)
    expect(study3d.traces).toEqual(["ext_3d", "gwo_3d"]);
  });

  it("gives one row per benchmark, ordered by length, with the gap to the best-known energy", () => {
    const rows = overviewRows(summary, "study_2d", benchmarks);
    expect(rows.map((r) => r.seqId)).toEqual(["S1-1", "S1-2", "S1-3", "S1-4", "S1-5", "S1-6", "S1-7", "S1-8", "S1-9", "S1-10", "S1-11"]);
    expect(rows.map((r) => r.n)).toEqual([...rows.map((r) => r.n)].sort((a, b) => a - b));
    const entries = summary?.experiments.get("study_2d")?.summary ?? [];
    for (const row of rows) {
      expect(row.cells.map((c) => c.variant)).toEqual(["GA", "ACO", "PSO", "GWO"]);
      for (const cell of row.cells) {
        const e = entries.find((x) => x.seq_id === row.seqId && x.variant === cell.variant);
        expect(cell.gap).toBeCloseTo((e?.mean ?? NaN) - row.bestKnown, 9);
        expect(cell.success).toBe(`${String(Math.round((e?.success_rate ?? 0) * (e?.runs ?? 0)))} / ${String(e?.runs)}`);
      }
      const means = row.cells.map((c) => c.mean ?? Infinity);
      expect(row.bestVariants).toEqual(row.cells.filter((c) => c.mean === Math.min(...means)).map((c) => c.variant));
    }
    expect(overviewRows(summary, "ext_3d", benchmarks).map((r) => r.cells.length)).toEqual([3, 3, 3, 3, 3]);
  });

  it("never turns a missing mean into a gap of 0", () => {
    const s = parseSummary({ experiments: { x: { pairwise: [], summary: [
      { variant: "GA", seq_id: "S1-1", runs: 3, best: null, mean: null, std: null, median: null, worst: null, success_rate: 0, evals_to_best_success: null, runtime_mean: 1 },
    ] } } });
    const [row] = overviewRows(s, "x", benchmarks);
    expect(row?.cells[0]).toMatchObject({ mean: null, gap: null });
    expect(row?.bestVariants).toEqual([]);
  });

  it("finds the frame shown at a shared evaluation count", () => {
    const refs = parseIndex(fromDisk("traces/main_2d/index.json"));
    const ref = refs?.find((r) => r.seq_id === "S1-7" && r.kind === "median" && r.algorithm === "ACO");
    const trace = parseTrace(fromDisk(ref?.file ?? ""));
    if (!trace) throw new Error("ACO trace must parse");
    const last = trace.frames.length - 1;
    expect(frameAtEvals(trace, -1)).toBe(0);
    expect(frameAtEvals(trace, Number.MAX_SAFE_INTEGER)).toBe(last);
    const mid = trace.frames.at(Math.floor(last / 2));
    const i = frameAtEvals(trace, mid?.evals ?? 0);
    expect(trace.frames.at(i)?.evals).toBeLessThanOrEqual(mid?.evals ?? 0);
    expect(trace.frames.at(i + 1)?.evals ?? Infinity).toBeGreaterThan(mid?.evals ?? 0);
  });
});

describe("Paper results tab: one central view", () => {
  it("has no dropdowns; a 2D/3D switch, an overview chart and a table of every benchmark", async () => {
    const node = await mounted();
    expect(node.querySelectorAll("select")).toHaveLength(0);
    expect(texts(node, ".pf-res-study button")).toEqual(["2D main study", "3D extension"]);
    expect(button(node, ".pf-res-study button", "2D")?.getAttribute("aria-pressed")).toBe("true");
    const chart = node.querySelector(".pf-gap");
    expect(chart?.getAttribute("role")).toBe("img");
    expect([...node.querySelectorAll(".pf-gap-series")].map((g) => g.getAttribute("data-variant"))).toEqual(["GA", "ACO", "PSO", "GWO"]);
    expect(texts(node, ".pf-gap-name")).toEqual(["GA", "ACO", "PSO", "GWO"]); // every series named, not colour only
    expect(node.querySelectorAll(".pf-overview tbody tr")).toHaveLength(11);
    expect(node.textContent).not.toContain("ACO-LS"); // removed from the site (spec PFOLD-DOM-028)
    expect(texts(node, ".pf-overview thead th")).toEqual(expect.arrayContaining(["GA", "ACO", "PSO", "GWO"]));
  });

  it("opens on S1-7 with every algorithm's median run side by side", async () => {
    const node = await mounted();
    expect(node.querySelector(".pf-dashboard h2")?.textContent).toContain("S1-7");
    expect(node.querySelector(".pf-overview .pf-pick[aria-current='true']")?.textContent).toBe("S1-7");
    expect(texts(node, ".pf-replay .pf-panel-title")).toEqual(["GA", "ACO", "PSO", "GWO"]);
    expect(texts(node, ".pf-replay .pf-panel-lattice").every((t) => t.includes("S1-7") && t.includes("median run"))).toBe(true);
    expect(button(node, ".pf-res-kind button", "Median")?.getAttribute("aria-pressed")).toBe("true");
    expect(node.querySelectorAll(".pf-replay .pf-play")).toHaveLength(1); // one control drives every panel
    expect(node.querySelectorAll(".pf-replay .pf-scrub")).toHaveLength(1);
  });

  it("selects a benchmark from the table and switches between median and best runs", async () => {
    const node = await mounted();
    await click(node.querySelector(".pf-overview button[data-seq='S1-4']"));
    expect(node.querySelector(".pf-dashboard h2")?.textContent).toContain("S1-4");
    expect(texts(node, ".pf-replay .pf-panel-lattice").every((t) => t.includes("S1-4"))).toBe(true);
    await click(button(node, ".pf-res-kind button", "Best"));
    expect(texts(node, ".pf-replay .pf-panel-lattice").every((t) => t.includes("best run"))).toBe(true);
    expect(node.querySelector("tr.pf-best .pf-best-pill")?.textContent).toBe("Best mean");
  });

  it("switches to the 3D extension", async () => {
    const node = await mounted();
    await click(button(node, ".pf-res-study button", "3D"));
    expect(button(node, ".pf-res-study button", "3D")?.getAttribute("aria-pressed")).toBe("true");
    expect(node.querySelectorAll(".pf-overview tbody tr")).toHaveLength(5);
    expect(node.querySelector(".pf-dashboard h2")?.textContent).toContain("S2-1");
    expect(texts(node, ".pf-replay .pf-panel-title")).toEqual(["GA", "ACO", "PSO", "GWO"]);
  });

  it("moves every panel to the same evaluation count", async () => {
    const node = await mounted();
    const scrub = node.querySelector<HTMLInputElement>(".pf-replay .pf-scrub");
    if (!scrub) throw new Error("scrub");
    scrub.value = "0";
    scrub.dispatchEvent(new Event("input"));
    expect(scrub.getAttribute("aria-valuetext")).toMatch(/^0 \/ [\d,]+ evaluations$/);
    scrub.value = scrub.max;
    scrub.dispatchEvent(new Event("input"));
    expect(node.querySelector(".pf-replay-status")?.textContent).toMatch(/^([\d,]+) \/ \1 evaluations$/);
    expect(texts(node, ".pf-replay .pf-energy-value").every((t) => /^−\d+$/.test(t))).toBe(true); // a final fold, never 0
  });

  it("never lets an older load replace a newer selection, and reports a failed recording", async () => {
    const pending: { path: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
    const node = await mounted((path) => {
      if (!path.includes("_s")) return Promise.resolve(fromDisk(path)); // summary and indexes answer at once
      return new Promise((resolve, reject) => pending.push({ path, resolve, reject }));
    });
    await click(node.querySelector(".pf-overview button[data-seq='S1-4']"));
    await click(node.querySelector(".pf-overview button[data-seq='S1-5']"));
    const answer = async (match: string): Promise<void> => {
      for (const p of pending.filter((x) => x.path.includes(match))) p.resolve(fromDisk(p.path));
      await flush();
    };
    await answer("S1-5_"); // the newer selection arrives first ...
    await answer("S1-4_"); // ... the older one last
    await answer("S1-7_"); // and the very first (default) one even later
    expect(texts(node, ".pf-replay .pf-panel-lattice").every((t) => t.includes("S1-5"))).toBe(true);

    await click(node.querySelector(".pf-overview button[data-seq='S1-6']"));
    pending.filter((p) => p.path.includes("S1-6_")).forEach((p) => {
      p.reject(new Error("HTTP 404"));
    });
    await flush();
    expect(node.querySelector(".pf-replay [role=alert]")?.textContent).toBe("A recording could not be loaded.");
  });
});

describe("review run 52: focus, cleanup and chart edge cases", () => {
  it("keeps keyboard focus on the control that was used, and keeps tables reachable", async () => {
    const node = await mounted();
    const pick = node.querySelector<HTMLElement>(".pf-overview button[data-seq='S1-4']");
    pick?.focus();
    await click(pick);
    expect(document.activeElement?.getAttribute("data-seq")).toBe("S1-4");
    await click(button(node, ".pf-res-kind button", "Best"));
    expect(document.activeElement?.textContent).toBe("Best run");
    await click(button(node, ".pf-res-study button", "3D"));
    expect(document.activeElement?.textContent).toBe("3D extension");
    for (const wrap of node.querySelectorAll(".pf-table-wrap")) {
      expect(wrap.getAttribute("role")).toBe("region");
      expect(wrap.getAttribute("tabindex")).toBe("0");
      expect(wrap.querySelector("caption")).not.toBeNull();
    }
  });

  it("stops a playing replay when another benchmark is chosen", async () => {
    const node = await mounted();
    const cleared = vi.spyOn(window, "clearInterval");
    await click(node.querySelector(".pf-replay .pf-play"));
    expect(node.querySelector(".pf-replay .pf-play")?.textContent).toBe("Pause");
    await click(node.querySelector(".pf-overview button[data-seq='S1-3']"));
    expect(cleared).toHaveBeenCalled();
    expect(node.querySelector(".pf-replay .pf-play")?.textContent).toBe("Play");
    cleared.mockRestore();
  });

  const cell = (variant: string, mean: number | null, bestKnown: number) =>
    ({ variant, mean, gap: mean === null ? null : mean - bestKnown, success: "0 / 30" });
  const row = (seqId: string, n: number, cells: ReturnType<typeof cell>[]) =>
    ({ seqId, n, bestKnown: -9, cells, bestVariants: [] });
  const viewBoxHeight = (svg: Element | null): number => Number(svg?.getAttribute("viewBox")?.split(" ")[3]);

  it("draws a single benchmark and names a method that has no valid fold", () => {
    const chart = gapChart([row("S1-1", 20, [cell("GA", -8, -9), cell("PSO", null, -9)])], "S1-1", () => undefined);
    expect(chart.querySelectorAll(".pf-gap-series[data-variant='GA'] circle")).toHaveLength(1);
    expect(chart.querySelectorAll(".pf-gap-series[data-variant='PSO'] path, .pf-gap-series[data-variant='PSO'] circle").length).toBeLessThanOrEqual(1);
    expect(chart.querySelector(".pf-gap-missing")?.textContent).toBe("Not drawn (no valid fold, NA): PSO.");
  });

  it("keeps every series name inside the chart when all gaps are 0", () => {
    const rows = [row("S1-1", 20, ["GA", "ACO", "PSO", "M4"].map((v) => cell(v, -9, -9)))];
    const chart = gapChart(rows, "S1-1", () => undefined);
    const h = viewBoxHeight(chart.querySelector("svg"));
    const ys = [...chart.querySelectorAll(".pf-gap-name")].map((t) => Number(t.getAttribute("y")));
    expect(ys).toHaveLength(4);
    expect(Math.max(...ys)).toBeLessThan(h);
    expect(new Set(ys).size).toBe(4); // no two names on top of each other
  });

  it("keeps a gap below 0 (a mean better than the best known) inside the plot", () => {
    const chart = gapChart([row("S1-1", 20, [cell("GA", -10, -9)]), row("S1-2", 24, [cell("GA", -8, -9)])], "S1-1", () => undefined);
    const marker = chart.querySelector(".pf-gap-series circle");
    const axisLabelY = Math.min(...[...chart.querySelectorAll(".pf-gap-seq")].map((t) => Number(t.getAttribute("y"))));
    expect(Number(marker?.getAttribute("cy"))).toBeLessThan(axisLabelY - 10);
  });
});

describe("ACO-LS is not on the site (spec PFOLD-DOM-028)", () => {
  it("exports no ACO-LS data, and the trace parser accepts only GA, ACO, PSO and GWO", () => {
    expect([...(summary?.experiments.keys() ?? [])]).toEqual(["main_2d", "ext_3d", "gwo_2d", "gwo_3d", "study_2d", "study_3d"]);
    expect(Object.keys(files).some((f) => f.includes("hybrid_2d") || f.includes("ACO-LS"))).toBe(false);
    const ref = parseIndex(fromDisk("traces/main_2d/index.json"))?.at(0);
    const trace = fromDisk(ref?.file ?? "") as { meta: Record<string, unknown> };
    expect(parseTrace({ ...trace, meta: { ...trace.meta, algorithm: "ACO-LS" } })).toBeNull();
  });
});
