// Convergence step chart (design handoff README §Convergence chart; PFOLD-DOM-014).
// viewBox 0 0 300 170, plot x 40..294, y 10..140; energy 0 at the top (lower is better, so the
// line descends); labels are HTML overlays in percentages so they stay legible at any width.

import { formatEnergy } from "../solver/options";
import { fmtEvalTick, fmtInt } from "../app/format";
import { el, svgEl } from "./dom";

export interface ConvergenceInput {
  points: readonly (readonly [number, number])[];
  now: number;
  budget: number;
  bestKnown: number | null;
}

export interface ConvergenceModel {
  yLo: number;
  yTicks: { value: number; y: number; label: string }[];
  xTicks: { x: number; label: string; align: "start" | "middle" | "end" }[];
  path: string | null;
  end: { x: number; y: number } | null;
  ref: { y: number; label: string } | null;
  empty: boolean;
  summary: string; // text alternative for assistive technology
}

const W = 300;
const H = 170;
const X0 = 40;
const X1 = 294;
const Y0 = 10;
const Y1 = 140;

const r1 = (v: number): number => Math.round(v * 10) / 10;

export function convergenceModel(input: ConvergenceInput): ConvergenceModel {
  const budget = Math.max(1, input.budget);
  // a loop, not Math.min(...points): a finished run can carry 200,000 history points
  let lowest = Math.min(-2, input.bestKnown ?? 0);
  let best: readonly [number, number] | null = null;
  for (const p of input.points) {
    if (p[1] < lowest) lowest = p[1];
    if (best === null || p[1] < best[1]) best = p;
  }
  const yLo = lowest - 1;
  const X = (e: number): number => X0 + (Math.min(Math.max(e, 0), budget) / budget) * (X1 - X0);
  const Y = (energy: number): number => Y0 + (energy / yLo) * (Y1 - Y0);
  const step = Math.max(1, Math.ceil(-yLo / 4));
  const yTicks = [];
  // ticks strictly above the axis floor, so no y label sits on the x-axis labels
  for (let v = 0; v > yLo; v -= step) yTicks.push({ value: v, y: r1(Y(v)), label: formatEnergy(v === 0 ? 0 : v) });
  const xTicks = [
    { x: X0, label: "0", align: "start" as const },
    { x: (X0 + X1) / 2, label: fmtEvalTick(Math.round(budget / 2)), align: "middle" as const },
    { x: X1, label: `${fmtEvalTick(budget)} evals`, align: "end" as const },
  ];
  let path: string | null = null;
  let end: { x: number; y: number } | null = null;
  const first = input.points[0];
  const last = input.points.at(-1);
  if (first && last) {
    path = `M ${X(first[0]).toFixed(1)} ${Y(first[1]).toFixed(1)}`;
    for (const [e, energy] of input.points.slice(1)) path += ` H ${X(e).toFixed(1)} V ${Y(energy).toFixed(1)}`;
    const xEnd = X(Math.max(input.now, last[0]));
    path += ` H ${xEnd.toFixed(1)}`;
    end = { x: r1(xEnd), y: r1(Y(last[1])) };
  }
  const known = input.bestKnown === null ? "" : `; best known ${formatEnergy(input.bestKnown)}`;
  return {
    yLo,
    yTicks,
    xTicks,
    path,
    end,
    ref: input.bestKnown === null ? null : { y: r1(Y(input.bestKnown)), label: `best known ${formatEnergy(input.bestKnown)}` },
    empty: path === null,
    summary: best
      ? `Best energy vs evaluations: best ${formatEnergy(best[1])} at ${fmtInt(best[0])} evaluations${known}`
      : `Best energy vs evaluations: no valid fold yet${known}`,
  };
}

function label(text: string, cls: string, left: number, top: number, align: "start" | "middle" | "end"): HTMLElement {
  const node = el("span", { class: `pf-conv-label ${cls} pf-align-${align}`, "aria-hidden": "true" }, [text]);
  node.style.left = `${((left / W) * 100).toFixed(2)}%`;
  node.style.top = `${((top / H) * 100).toFixed(2)}%`;
  return node;
}

export function renderConvergence(model: ConvergenceModel, color: string): HTMLElement {
  const svg = svgEl("svg", { viewBox: `0 0 ${String(W)} ${String(H)}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  for (const t of model.yTicks) svg.appendChild(svgEl("line", { class: "pf-conv-grid", x1: X0, x2: X1, y1: t.y, y2: t.y, "vector-effect": "non-scaling-stroke" }));
  svg.appendChild(svgEl("line", { class: "pf-conv-axis", x1: X0, x2: X1, y1: Y1, y2: Y1, "vector-effect": "non-scaling-stroke" }));
  if (model.ref) {
    svg.appendChild(svgEl("line", { class: "pf-conv-ref", x1: X0, x2: X1, y1: model.ref.y, y2: model.ref.y, "vector-effect": "non-scaling-stroke" }));
  }
  if (model.path && model.end) {
    svg.appendChild(svgEl("path", { class: "pf-series", d: model.path, stroke: color, fill: "none", "vector-effect": "non-scaling-stroke" }));
  }
  const node = el("div", { class: "pf-conv", role: "img", "aria-label": model.summary }, [svg]);
  if (model.end) {
    // the end dot is an HTML overlay too, so it stays round although the svg stretches
    const dot = el("span", { class: "pf-conv-dot" });
    dot.style.left = `${((model.end.x / W) * 100).toFixed(2)}%`;
    dot.style.top = `${((model.end.y / H) * 100).toFixed(2)}%`;
    dot.style.backgroundColor = color;
    node.appendChild(dot);
  }
  for (const t of model.yTicks) node.appendChild(label(t.label, "pf-conv-y", 34, t.y, "end"));
  for (const t of model.xTicks) node.appendChild(label(t.label, "pf-conv-x", t.x, Y1 + 6, t.align));
  if (model.ref) node.appendChild(label(model.ref.label, "pf-conv-ref-label", X1, model.ref.y, "end"));
  if (model.empty) node.appendChild(el("span", { class: "pf-conv-empty", "aria-hidden": "true" }, ["No valid fold yet"]));
  return node;
}
