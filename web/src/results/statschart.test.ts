// @vitest-environment happy-dom
// One statistics chart per benchmark (spec PFOLD-DOM-027): energy axis with grid and coordinates,
// a row per method with its numbers, and significance brackets. Uses the REAL exported summary.
import { describe, expect, it } from "vitest";

import summaryJson from "../../public/data/summary.json";
import { pairRows, parseSummary, summaryRows } from "./results";
import { statsChart } from "./statschart";

const summary = parseSummary(summaryJson);
const EXP = "main_2d_ls";
const SEQ = "S1-7";
const BEST_KNOWN = -36;
const texts = (root: ParentNode, sel: string): string[] => [...root.querySelectorAll(sel)].map((n) => n.textContent);
const num = (el: Element | null | undefined, attr: string): number => Number(el?.getAttribute(attr));

describe("statistics chart", () => {
  const chart = statsChart(summary, EXP, SEQ, BEST_KNOWN);
  const rows = summaryRows(summary, EXP, SEQ);
  const pairs = pairRows(summary, EXP, SEQ);

  it("is one labelled image with a row per method in display order", () => {
    const svg = chart.querySelector("svg.pf-stats");
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toContain(SEQ);
    expect([...chart.querySelectorAll(".pf-stats-row")].map((g) => g.getAttribute("data-variant"))).toEqual(["GA", "ACO", "PSO", "ACO-LS"]);
    expect(texts(chart, ".pf-stats-name")).toEqual(["GA", "ACO", "PSO", "ACO-LS"]);
  });

  it("prints every method's numbers beside its row", () => {
    for (const r of rows) {
      const row = chart.querySelector(`.pf-stats-row[data-variant="${r.algorithm}"]`);
      const text = texts(row ?? document, ".pf-stats-nums").join(" ");
      for (const part of [`best ${r.best}`, `mean ${r.mean}`, `median ${r.median}`, `worst ${r.worst}`, `reached ${r.success}`]) {
        expect(text).toContain(part);
      }
    }
    expect(texts(chart, ".pf-stats-row .pf-stats-flag")).toEqual(["best mean"]); // marked in text, not colour only
  });

  it("draws an energy axis with grid lines, round integer ticks and lower energy to the right", () => {
    const ticks = [...chart.querySelectorAll(".pf-stats-tick")];
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    const values = ticks.map((t) => Number(t.getAttribute("data-value")));
    expect(values.every(Number.isInteger)).toBe(true);
    const xs = ticks.map((t) => num(t.querySelector("line.pf-stats-grid"), "x1"));
    for (let i = 1; i < values.length; i += 1) {
      const dv = (values.at(i) ?? 0) - (values.at(i - 1) ?? 0);
      const dx = (xs.at(i) ?? 0) - (xs.at(i - 1) ?? 0);
      expect(Math.sign(dx)).toBe(-Math.sign(dv));
    }
    expect(texts(chart, ".pf-stats-tick text").every((t) => /^(0|−\d+)$/.test(t))).toBe(true);
    expect(chart.querySelector(".pf-stats-ref-label")?.textContent).toBe("best known −36");
  });

  it("fits the axis to the data instead of starting at 0", () => {
    const values = [...chart.querySelectorAll(".pf-stats-tick")].map((t) => Number(t.getAttribute("data-value")));
    const worst = Math.max(...(summary?.experiments.get(EXP)?.summary ?? []).filter((e) => e.seq_id === SEQ).map((e) => e.worst ?? -Infinity));
    expect(Math.max(...values)).toBeLessThanOrEqual(worst + 5); // S1-7: worst run -26, so no tick near 0
    expect(Math.min(...values)).toBeGreaterThanOrEqual(BEST_KNOWN - 5);
  });

  it("joins every significant pair with a labelled bracket and lists the others under the chart", () => {
    const significant = pairs.filter((p) => p.verdict.endsWith("better"));
    expect(chart.querySelectorAll(".pf-stats-bracket")).toHaveLength(significant.length);
    const labels = texts(chart, ".pf-stats-bracket-label");
    for (const p of significant) {
      const winner = p.verdict.replace(" better", "");
      const loser = p.pair.split(" vs ").find((m) => m !== winner) ?? "?";
      const label = labels.find((t) => t.startsWith(`${winner} beats ${loser} `));
      expect(label, p.pair).toMatch(/ · A₁₂ \d\.\d\d · p (< 0\.001|\d\.\d{3})$/);
    }
    const ns = chart.querySelector(".pf-stats-ns")?.textContent ?? "";
    for (const p of pairs.filter((x) => !x.verdict.endsWith("better"))) expect(ns).toContain(p.pair);
  });

  it("never overlaps two brackets in a lane or two bracket labels", () => {
    const spans = [...chart.querySelectorAll(".pf-stats-bracket")].map((b) => ({
      lane: b.getAttribute("data-lane"),
      lo: Number(b.getAttribute("data-from")),
      hi: Number(b.getAttribute("data-to")),
    }));
    for (const a of spans) {
      for (const b of spans) {
        if (a !== b && a.lane === b.lane) expect(a.hi < b.lo || b.hi < a.lo).toBe(true);
      }
    }
    const ys = [...chart.querySelectorAll(".pf-stats-bracket-label")].map((t) => num(t, "y")).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) expect((ys.at(i) ?? 0) - (ys.at(i - 1) ?? 0)).toBeGreaterThanOrEqual(14);
  });

  it("keeps every number and test in a hidden table for screen readers", () => {
    const hidden = chart.querySelector(".pf-visually-hidden");
    expect(hidden?.querySelector("caption")?.textContent).toContain(SEQ);
    const head = texts(hidden ?? document, "thead th");
    for (const h of ["Best", "Mean ± sd", "Median", "Worst", "Reached best known", "Evals to best (successes)", "Mean runtime"]) expect(head).toContain(h);
    expect(texts(hidden ?? document, ".pf-stats-pairs tbody th")).toEqual(pairs.map((p) => p.pair));
  });
});

describe("statistics chart: missing data", () => {
  it("says NA for a method without a valid fold and draws no bar for it", () => {
    const s = parseSummary({ experiments: { x: { pairwise: [{ seq_id: "S", a: "GA", b: "PSO", p_holm_global: null, a12: null }], summary: [
      { variant: "GA", seq_id: "S", runs: 3, best: -5, mean: -4, std: 1, median: -4, worst: -3, success_rate: 0, evals_to_best_success: null, runtime_mean: 1 },
      { variant: "PSO", seq_id: "S", runs: 3, best: null, mean: null, std: null, median: null, worst: null, success_rate: 0, evals_to_best_success: null, runtime_mean: 1 },
    ] } } });
    const chart = statsChart(s, "x", "S", -6);
    const pso = chart.querySelector('.pf-stats-row[data-variant="PSO"]');
    expect(pso?.querySelector(".pf-stats-bar")).toBeNull();
    expect(pso?.textContent).toContain("no valid fold (NA)");
    expect(chart.querySelectorAll(".pf-stats-bracket")).toHaveLength(0);
    expect(chart.querySelector(".pf-stats-ns")?.textContent).toContain("GA vs PSO (not tested, NA)");
  });
});

describe("statistics chart: orientation and edge cases (review run 55)", () => {
  const entry = (variant: string, best: number, worst: number) =>
    ({ variant, seq_id: "S", runs: 10, best, mean: (best + worst) / 2, std: 1, median: (best + worst) / 2, worst, success_rate: 0, evals_to_best_success: null, runtime_mean: 1 });

  it("credits the method with the lower energies: a12 = 0.2 means the second method wins with A12 0.80", () => {
    const s = parseSummary({ experiments: { x: { summary: [entry("GA", -8, -5), entry("ACO", -9, -7)], pairwise: [{ seq_id: "S", a: "GA", b: "ACO", p_holm_global: 0.01, a12: 0.2 }] } } });
    const chart = statsChart(s, "x", "S", -9);
    expect(texts(chart, ".pf-stats-bracket-label")).toEqual(["ACO beats GA · A₁₂ 0.80 · p 0.010"]);
  });

  it("keeps every bracket label inside the chart, below the best-known label", () => {
    const methods = ["GA", "ACO", "PSO", "ACO-LS"];
    const pairwise = methods.flatMap((a, i) => methods.slice(i + 1).map((b) => ({ seq_id: "S", a, b, p_holm_global: 0.001, a12: 0.9 })));
    const s = parseSummary({ experiments: { x: { summary: methods.map((m, i) => entry(m, -10 - i, -5 - i)), pairwise } } });
    const chart = statsChart(s, "x", "S", -15);
    const height = Number(chart.querySelector("svg")?.getAttribute("viewBox")?.split(" ")[3]);
    const refY = num(chart.querySelector(".pf-stats-ref-label"), "y");
    const ys = [...chart.querySelectorAll(".pf-stats-bracket-label")].map((t) => num(t, "y"));
    expect(ys).toHaveLength(6);
    for (const y of ys) {
      expect(y).toBeGreaterThan(refY);
      expect(y).toBeLessThan(height);
    }
    const lanes = new Set([...chart.querySelectorAll(".pf-stats-bracket")].map((b) => b.getAttribute("data-lane")));
    expect(lanes.size).toBeGreaterThan(2); // nested brackets really use several lanes
  });

  it("draws a sensible axis with no data and without a best-known energy", () => {
    const empty = statsChart(parseSummary({ experiments: { x: { summary: [], pairwise: [] } } }), "x", "S", null);
    expect(empty.querySelectorAll(".pf-stats-row")).toHaveLength(0);
    expect(empty.querySelectorAll(".pf-stats-tick").length).toBeGreaterThan(0);
    expect(empty.querySelector(".pf-stats-ref")).toBeNull();
    const same = statsChart(parseSummary({ experiments: { x: { summary: [entry("GA", -4, -4)], pairwise: [] } } }), "x", "S", null);
    expect([...same.querySelectorAll(".pf-stats-tick")].every((t) => Number(t.getAttribute("data-value")) <= 0)).toBe(true);
  });
});
