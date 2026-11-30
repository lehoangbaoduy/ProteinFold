// One statistics chart per benchmark (spec PFOLD-DOM-027): the summary table, the range plot and
// the pairwise tests in one SVG. An energy axis with grid lines and round ticks (lower energy to the
// right), the best-known energy as a dashed line, one row per method (worst-best bar, median tick,
// mean dot) with its numbers beside it, and a bracket joining every pair that differs significantly.
// Every number also sits in a visually hidden table for screen readers.

import { formatEnergy } from "../solver/options";
import { el, svgEl } from "../views/dom";
import { pairRows, summaryRows, variantRank, type Summary } from "./results";

const COLORS = new Map([["GA", "#0072B2"], ["ACO", "#D55E00"], ["PSO", "#009E73"], ["ACO-LS", "#6A3D9A"]]);
const TEXT_COLORS = new Map([["GA", "#005A8C"], ["ACO", "#A84A00"], ["PSO", "#007A59"], ["ACO-LS", "#5A2F86"]]); // >= 4.5:1
/** Series colour of a method (bars, lines). */
export const colorOf = (variant: string): string => COLORS.get(variant) ?? "#474E59";
/** Text colour of a method: the same hue, dark enough for text. */
export const textColorOf = (variant: string): string => TEXT_COLORS.get(variant) ?? "#474E59";

const ROW_H = 58;
const TOP = 46;
const PLOT_L = 132;
const PLOT_R = 520;
const NUMS_X = 548;
const BRACKET_X0 = 880;
const LANE_W = 16;
const LABEL_GAP = 16;

/** Round tick step (1, 2, 5, 10, ...) giving at most eight ticks over `span`. */
function tickStep(span: number): number {
  for (let magnitude = 1; ; magnitude *= 10) {
    for (const m of [1, 2, 5]) if (span / (m * magnitude) <= 8) return m * magnitude;
  }
}

interface Bracket {
  pair: string;
  from: number; // row indices, from < to
  to: number;
  lane: number;
  label: string;
  winner: string;
}

export function statsChart(summary: Summary | null, experiment: string, seqId: string, bestKnown: number | null): HTMLElement {
  const entries = (summary?.experiments.get(experiment)?.summary ?? [])
    .filter((s) => s.seq_id === seqId)
    .sort((a, b) => variantRank(a.variant) - variantRank(b.variant));
  const rows = summaryRows(summary, experiment, seqId); // same order as `entries`
  const tests = (summary?.experiments.get(experiment)?.pairwise ?? []).filter((p) => p.seq_id === seqId);
  const testText = pairRows(summary, experiment, seqId); // same order as `tests`
  const index = new Map(entries.map((e, i) => [e.variant, i]));
  const n = entries.length;
  const plotBottom = TOP + n * ROW_H;

  // energy axis: lower energy to the right, like the range plot it replaces
  const values = [...entries.flatMap((e) => [e.best, e.worst]), bestKnown].filter((v): v is number => v !== null);
  const top = values.length > 0 ? Math.max(...values) : -1; // highest (worst) energy shown
  const bottom = values.length > 0 ? Math.min(...values) : -2;
  const hi = Math.min(0, Math.ceil(top) + 1);
  const lo = Math.min(hi - 1, Math.floor(bottom) - 1);
  const step = tickStep(hi - lo);
  const X = (v: number): number => PLOT_L + ((hi - v) / (hi - lo)) * (PLOT_R - PLOT_L);
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);

  // significance brackets: shortest first, each in the first lane where it overlaps nothing
  const lanes: { from: number; to: number }[][] = [];
  const brackets: Bracket[] = [];
  const quiet: string[] = [];
  tests.forEach((t, k) => {
    const text = testText.at(k);
    const ia = index.get(t.a);
    const ib = index.get(t.b);
    if (!text) return;
    if (ia === undefined || ib === undefined) {
      quiet.push(`${text.pair} (method not in the chart)`);
      return;
    }
    if (t.p_holm_global === null || t.a12 === null) {
      quiet.push(`${text.pair} (not tested, NA)`);
      return;
    }
    if (t.p_holm_global >= 0.05) {
      quiet.push(`${text.pair} (p = ${text.p})`);
      return;
    }
    const aWins = t.a12 > 0.5;
    const winner = aWins ? t.a : t.b;
    const loser = aWins ? t.b : t.a;
    const a12 = aWins ? t.a12 : 1 - t.a12;
    brackets.push({ pair: text.pair, from: Math.min(ia, ib), to: Math.max(ia, ib), lane: 0, winner, label: `${winner} beats ${loser} · A₁₂ ${a12.toFixed(2)} · p ${text.p}` });
  });
  brackets.sort((a, b) => a.to - a.from - (b.to - b.from) || a.from - b.from);
  for (const b of brackets) {
    let lane = lanes.findIndex((used) => used.every((u) => u.to < b.from || b.to < u.from));
    if (lane < 0) lane = lanes.push([]) - 1;
    lanes.at(lane)?.push({ from: b.from, to: b.to });
    b.lane = lane;
  }
  const labelX = BRACKET_X0 + Math.max(1, lanes.length) * LANE_W + 14;
  const W = brackets.length > 0 ? labelX + 370 : BRACKET_X0; // room for the longest label, e.g. "ACO-LS beats ACO · A₁₂ 0.93 · p < 0.001"
  const H = plotBottom + 46;
  const rowY = (i: number): number => TOP + i * ROW_H + ROW_H / 2;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${String(W)} ${String(H)}`,
    class: "pf-stats",
    role: "img",
    "aria-label": `Final energies on ${seqId} for ${entries.map((e) => e.variant).join(", ")}: worst-to-best range, median and mean of every method on an energy axis, ${String(brackets.length)} significant pairwise difference${brackets.length === 1 ? "" : "s"} marked with brackets. The same numbers are in the table that follows.`,
  });

  for (const v of ticks) {
    svg.append(svgEl("g", { class: "pf-stats-tick", "data-value": v }, [
      svgEl("line", { class: "pf-stats-grid", x1: X(v), x2: X(v), y1: TOP - 8, y2: plotBottom }),
      svgEl("text", { class: "pf-stats-axis", x: X(v), y: plotBottom + 18, "text-anchor": "middle" }, [formatEnergy(v)]),
    ]));
  }
  svg.append(
    svgEl("line", { class: "pf-stats-baseline", x1: PLOT_L, x2: PLOT_R, y1: plotBottom, y2: plotBottom }),
    svgEl("text", { class: "pf-stats-axis", x: (PLOT_L + PLOT_R) / 2, y: plotBottom + 38, "text-anchor": "middle" }, ["final energy (lower is better →)"]),
  );
  if (bestKnown !== null) {
    svg.append(
      svgEl("line", { class: "pf-stats-ref", x1: X(bestKnown), x2: X(bestKnown), y1: TOP - 14, y2: plotBottom }),
      svgEl("text", { class: "pf-stats-ref-label", x: X(bestKnown), y: TOP - 22, "text-anchor": "middle" }, [`best known ${formatEnergy(bestKnown)}`]),
    );
  }

  entries.forEach((e, i) => {
    const r = rows.at(i);
    const y = rowY(i);
    const g = svgEl("g", { class: "pf-stats-row", "data-variant": e.variant }, [
      svgEl("text", { class: "pf-stats-name", x: 0, y: y + 5, fill: textColorOf(e.variant) }, [e.variant]),
    ]);
    if (r?.isBestMean) g.append(svgEl("text", { class: "pf-stats-flag", x: 0, y: y + 22 }, ["best mean"]));
    if (e.best !== null && e.worst !== null) {
      g.append(svgEl("line", { class: "pf-stats-bar", x1: X(e.worst), x2: X(e.best), y1: y, y2: y, stroke: colorOf(e.variant) }));
      if (e.median !== null) g.append(svgEl("line", { class: "pf-stats-median", x1: X(e.median), x2: X(e.median), y1: y - 11, y2: y + 11 }));
      if (e.mean !== null) g.append(svgEl("circle", { class: "pf-stats-mean", cx: X(e.mean), cy: y, r: 5.5 }));
    } else {
      g.append(svgEl("text", { class: "pf-stats-na", x: PLOT_L + 8, y: y + 5 }, ["no valid fold (NA)"]));
    }
    if (r) {
      g.append(
        svgEl("text", { class: "pf-stats-nums", x: NUMS_X, y: y - 4 }, [`best ${r.best} · mean ${r.mean}`]),
        svgEl("text", { class: "pf-stats-nums pf-stats-nums-2", x: NUMS_X, y: y + 15 }, [`median ${r.median} · worst ${r.worst} · reached ${r.success}`]),
      );
    }
    svg.append(g);
  });

  // bracket labels at the bracket's middle, nudged apart and kept inside the chart
  const placed = brackets
    .map((b) => ({ b, y: (rowY(b.from) + rowY(b.to)) / 2 + 4 }))
    .sort((p, q) => p.y - q.y);
  placed.forEach((p, i) => {
    const prev = placed.at(i - 1);
    if (i > 0 && prev && p.y - prev.y < LABEL_GAP) p.y = prev.y + LABEL_GAP;
  });
  for (let i = placed.length - 1; i >= 0; i -= 1) {
    const cur = placed.at(i);
    const next = placed.at(i + 1);
    if (cur) cur.y = Math.min(cur.y, next ? next.y - LABEL_GAP : plotBottom + 30);
  }
  // never above the first row: push down again from the top if the upward pass went too far
  placed.forEach((p, i) => {
    const prev = placed.at(i - 1);
    p.y = Math.max(p.y, i > 0 && prev ? prev.y + LABEL_GAP : TOP + 4);
  });
  for (const { b, y } of placed) {
    const x = BRACKET_X0 + b.lane * LANE_W;
    const yA = rowY(b.from);
    const yB = rowY(b.to);
    const mid = (yA + yB) / 2;
    svg.append(svgEl("g", { class: "pf-stats-bracket", "data-pair": b.pair, "data-lane": b.lane, "data-from": b.from, "data-to": b.to }, [
      svgEl("path", { d: `M${String(x - 7)} ${String(yA)}H${String(x)}V${String(yB)}H${String(x - 7)}` }),
      svgEl("line", { class: "pf-stats-leader", x1: x, y1: mid, x2: labelX - 4, y2: y - 4 }),
      svgEl("text", { class: "pf-stats-bracket-label", x: labelX, y, fill: textColorOf(b.winner) }, [b.label]),
    ]));
  }

  const hidden = el("div", { class: "pf-visually-hidden" }, [
    el("table", {}, [
      el("caption", {}, [`Final energies on ${seqId}`]),
      el("thead", {}, [el("tr", {}, ["Method", "Best", "Mean ± sd", "Median", "Worst", "Reached best known", "Evals to best (successes)", "Mean runtime"].map((h) => el("th", { scope: "col" }, [h])))]),
      el("tbody", {}, rows.map((r) => el("tr", { class: r.isBestMean ? "pf-best" : null }, [
        el("th", { scope: "row" }, [r.algorithm]),
        ...[r.best, el("span", {}, [r.isBestMean ? el("span", { class: "pf-best-pill" }, ["Best mean"]) : null, r.mean]), r.median, r.worst, r.success, r.evalsToBest, r.runtime].map((c) => el("td", {}, [c])),
      ]))),
    ]),
    el("table", { class: "pf-stats-pairs" }, [
      el("caption", {}, [`Pairwise tests on ${seqId}`]),
      el("thead", {}, [el("tr", {}, ["Pair", "p (Holm-corrected)", "A₁₂", "Result"].map((h) => el("th", { scope: "col" }, [h])))]),
      el("tbody", {}, testText.map((p) => el("tr", {}, [el("th", { scope: "row" }, [p.pair]), el("td", {}, [p.p]), el("td", {}, [p.a12]), el("td", {}, [p.verdict])]))),
    ]),
  ]);

  return el("div", { class: "pf-stats-wrap" }, [
    el("div", { class: "pf-stats-scroll", role: "region", tabindex: 0, "aria-label": `Statistics chart for ${seqId}, scrolls sideways on small screens` }, [svg]),
    quiet.length > 0 ? el("p", { class: "pf-stats-ns" }, [`No significant difference: ${quiet.join(" · ")}.`]) : null,
    el("p", { class: "pf-help" }, [
      "Bar: worst to best of the runs. Tick: median. Dot: mean. A bracket joins two methods whose final energies differ significantly (Holm-corrected over all tests of the study, p < 0.05); A₁₂ is the probability that a run of the better method ends lower than a run of the other (0.5 = no difference).",
    ]),
    hidden,
  ]);
}
