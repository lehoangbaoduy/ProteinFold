// Paper-results tab (PRD FR-W1 replay, FR-W2 dashboard; PFOLD-DOM-016, redesigned in
// PFOLD-DOM-024). One central view without dropdowns: a 2D/3D switch, an overview of every
// benchmark (gap chart + table whose rows select a benchmark), the selected benchmark's statistics,
// and a replay of every algorithm's recorded run, all driven by one Play/scrub over evaluations.
//
// Lifecycle: every load carries a generation number and is dropped if a newer selection has
// started since (an older fetch that resolves last can never replace the newer view); the shown
// replay owns its timer and 3D views and releases them when it is replaced.

import { fmtInt } from "../app/format";
import { formatEnergy, type Benchmark } from "../solver/options";
import { convergenceModel, renderConvergence } from "../views/convergence";
import { el, icon, svgEl } from "../views/dom";
import { createFold2DView, fold2dLabel } from "../views/fold2d";
import { createFold3D, type Fold3DLike } from "../views/fold3d";
import { motionAllowed } from "../views/foldmotion";
import { heatmapModel, renderHeatmap } from "../views/heatmap";
import {
  frameAtEvals,
  overviewRows,
  pairRows,
  parseIndex,
  parseSummary,
  parseTrace,
  replayState,
  STUDIES,
  summaryExperiment,
  summaryRows,
  variantRank,
  type OverviewRow,
  type Study,
  type Summary,
  type Trace,
  type TraceRef,
} from "./results";

export type FetchJson = (path: string) => Promise<unknown>;

const FRAME_MS = 60;
const STEPS = 200; // replay positions from 0 to the full budget

const COLORS = new Map([["GA", "#0072B2"], ["ACO", "#D55E00"], ["PSO", "#009E73"], ["ACO-LS", "#6A3D9A"]]);
const colorOf = (variant: string): string => COLORS.get(variant) ?? "#474E59";
const TEXT_COLORS = new Map([["GA", "#005A8C"], ["ACO", "#A84A00"], ["PSO", "#007A59"], ["ACO-LS", "#5A2F86"]]); // >= 4.5:1 on white
const textColorOf = (variant: string): string => TEXT_COLORS.get(variant) ?? "#474E59";
const cssClass = (variant: string): string => `pf-${variant.toLowerCase()}`;

/** Range plot from the summary: worst..best bar, median tick, mean dot (all from summary.json). */
export function rangePlot(summary: Summary | null, experiment: string, seqId: string, bestKnown: number | null): HTMLElement {
  const entries = (summary?.experiments.get(experiment)?.summary ?? [])
    .filter((s) => s.seq_id === seqId && s.best !== null && s.worst !== null)
    .sort((a, b) => variantRank(a.variant) - variantRank(b.variant));
  if (entries.length === 0) return el("p", { class: "pf-help" }, ["No valid folds to plot."]);
  const runs = entries[0]?.runs ?? 0;
  const lo = Math.min(...entries.map((e) => e.best ?? 0), bestKnown ?? 0) - 1;
  const hi = Math.max(...entries.map((e) => e.worst ?? 0)) + 1;
  const W = 600;
  const rowH = 40;
  const H = entries.length * rowH + 30;
  const X = (v: number): number => 90 + ((hi - v) / (hi - lo)) * (W - 110); // lower energy to the right
  const svg = svgEl("svg", {
    viewBox: `0 0 ${String(W)} ${String(H)}`,
    class: "pf-range",
    role: "img",
    "aria-label": `Final energies of ${String(runs)} runs per algorithm on ${seqId}: worst-to-best range, median and mean (also in the table above)`,
  });
  if (bestKnown !== null) {
    svg.append(
      svgEl("line", { class: "pf-conv-ref", x1: X(bestKnown), x2: X(bestKnown), y1: 4, y2: H - 22 }),
      svgEl("text", { x: X(bestKnown), y: H - 6, "text-anchor": "middle", class: "pf-range-text" }, [`best known ${formatEnergy(bestKnown)}`]),
    );
  }
  entries.forEach((e, i) => {
    const y = 20 + i * rowH;
    svg.append(
      svgEl("text", { x: 4, y: y + 5, class: "pf-range-label" }, [e.variant]),
      svgEl("line", { x1: X(e.worst ?? 0), x2: X(e.best ?? 0), y1: y, y2: y, stroke: colorOf(e.variant), "stroke-width": 6, "stroke-linecap": "round" }),
      svgEl("line", { x1: X(e.median ?? 0), x2: X(e.median ?? 0), y1: y - 10, y2: y + 10, stroke: "#1A1D21", "stroke-width": 2 }),
      svgEl("circle", { cx: X(e.mean ?? 0), cy: y, r: 5, fill: "#FFFFFF", stroke: "#1A1D21", "stroke-width": 2 }),
    );
  });
  return el("div", { class: "pf-range-wrap" }, [
    svg,
    el("p", { class: "pf-help" }, [`Bar: worst to best of ${String(runs)} runs. Tick: median. Circle: mean. Lower energy is to the right.`]),
  ]);
}

/** A marker of a distinct shape per method, so the series differ by more than colour. */
function marker(variant: string, x: number, y: number, color: string): SVGElement {
  const common = { fill: color, stroke: "#FFFFFF", "stroke-width": 1.5 };
  const p = (pts: [number, number][]): string => `M${pts.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join("L")}Z`;
  if (variant === "ACO") return svgEl("rect", { x: x - 5, y: y - 5, width: 10, height: 10, ...common });
  if (variant === "PSO") return svgEl("path", { d: p([[x, y - 6.5], [x + 6, y + 4.5], [x - 6, y + 4.5]]), ...common });
  if (variant === "ACO-LS") return svgEl("path", { d: p([[x, y - 6.5], [x + 6.5, y], [x, y + 6.5], [x - 6.5, y]]), ...common });
  return svgEl("circle", { cx: x, cy: y, r: 5.5, ...common });
}

const gapText = (gap: number): string => (Math.abs(gap) < 0.005 ? "0" : gap.toFixed(2));
const variantsOf = (rows: readonly OverviewRow[]): string[] =>
  [...new Set(rows.flatMap((r) => r.cells.map((c) => c.variant)))].sort((a, b) => variantRank(a) - variantRank(b));

/** Mean gap to the best-known energy for every benchmark (x, by length) and method (one named line each). */
export function gapChart(rows: readonly OverviewRow[], selected: string, onPick: (seqId: string) => void): HTMLElement {
  const variants = variantsOf(rows);
  const gaps = rows.flatMap((r) => r.cells.map((c) => c.gap)).filter((g): g is number => g !== null);
  // round axis steps (1, 2 or 5 times a power of ten), about four of them
  const raw = Math.max(1, Math.max(0, ...gaps)) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const tickStep = [1, 2, 5, 10].map((m) => m * magnitude).find((v) => v >= raw) ?? raw;
  const top = Math.ceil(Math.max(1, ...gaps) / tickStep) * tickStep;
  const bottom = Math.min(0, Math.floor(Math.min(0, ...gaps) / tickStep) * tickStep); // 0 unless a mean beat E*
  const W = 760;
  const H = 320;
  const left = 52;
  const right = 82; // room for the series names
  const plotTop = 16;
  const plotBottom = H - 52;
  const step = rows.length > 1 ? (W - left - right) / (rows.length - 1) : 0;
  const band = Math.max(step, 40);
  const X = (i: number): number => left + (rows.length > 1 ? i * step : (W - left - right) / 2);
  const Y = (g: number): number => plotBottom - ((g - bottom) / (top - bottom)) * (plotBottom - plotTop);
  const svg = svgEl("svg", {
    viewBox: `0 0 ${String(W)} ${String(H)}`,
    class: "pf-gap",
    role: "img",
    "aria-label": `Mean gap to the best-known energy on each of ${String(rows.length)} benchmarks for ${variants.join(", ")}; 0 means every run reached it. The same numbers are in the table below.`,
  });
  const sel = rows.findIndex((r) => r.seqId === selected);
  if (sel >= 0) svg.append(svgEl("rect", { class: "pf-gap-sel", x: X(sel) - band / 2, y: plotTop - 8, width: band, height: plotBottom - plotTop + 46 }));
  const ticks = Array.from({ length: Math.round((top - bottom) / tickStep) + 1 }, (_, i) => Math.round((bottom + i * tickStep) * 1000) / 1000);
  for (const t of ticks) {
    svg.append(
      svgEl("line", { class: "pf-gap-grid", x1: left, x2: W - right, y1: Y(t), y2: Y(t) }),
      svgEl("text", { class: "pf-gap-axis", x: left - 8, y: Y(t) + 4, "text-anchor": "end" }, [String(t)]),
    );
  }
  const mid = (plotTop + plotBottom) / 2;
  svg.append(svgEl("text", { class: "pf-gap-axis", x: 14, y: mid, transform: `rotate(-90 14 ${String(mid)})`, "text-anchor": "middle" }, ["gap to best known"]));
  rows.forEach((r, i) => {
    svg.append(
      svgEl("text", { class: "pf-gap-axis pf-gap-seq", x: X(i), y: plotBottom + 20, "text-anchor": "middle" }, [r.seqId]),
      svgEl("text", { class: "pf-gap-axis", x: X(i), y: plotBottom + 36, "text-anchor": "middle" }, [`n = ${String(r.n)}`]),
    );
  });
  const labels: { variant: string; y: number }[] = [];
  for (const variant of variants) {
    const color = colorOf(variant);
    const g = svgEl("g", { class: "pf-gap-series", "data-variant": variant });
    const points = rows.map((r, i) => ({ i, r, cell: r.cells.find((c) => c.variant === variant) }));
    let d = "";
    let pen = false;
    for (const { i, cell } of points) {
      if (cell?.gap == null) {
        pen = false; // NA breaks the line: never drawn as a gap of 0
        continue;
      }
      d += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(cell.gap).toFixed(1)}`;
      pen = true;
    }
    g.append(svgEl("path", { d, fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round" }));
    for (const { i, r, cell } of points) {
      if (cell?.gap == null || cell.mean === null) continue;
      const m = marker(variant, X(i), Y(cell.gap), color);
      m.append(svgEl("title", {}, [`${variant} on ${r.seqId}: mean ${formatEnergy(Math.round(cell.mean * 100) / 100)}, gap ${gapText(cell.gap)}, reached ${cell.success}`]));
      g.append(m);
    }
    const last = [...points].reverse().find((pt) => pt.cell?.gap != null);
    if (last?.cell?.gap != null) labels.push({ variant, y: Y(last.cell.gap) });
    svg.append(g);
  }
  // series names at the right end, nudged apart so they never overlap
  labels.sort((a, b) => a.y - b.y);
  labels.forEach((cur, i) => {
    const prev = labels.at(i - 1);
    if (i > 0 && prev && cur.y - prev.y < 16) cur.y = prev.y + 16;
  });
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const cur = labels.at(i);
    const next = labels.at(i + 1);
    if (cur) cur.y = Math.min(cur.y, next ? next.y - 16 : plotBottom);
  }
  for (const variant of variants) {
    const label = labels.find((l) => l.variant === variant);
    if (label) svg.append(svgEl("text", { class: "pf-gap-name", x: W - right + 10, y: label.y + 5, fill: textColorOf(variant) }, [variant]));
  }
  // mouse shortcut, drawn last so it is on top; the table rows below are the keyboard way to pick
  rows.forEach((r, i) => {
    const hit = svgEl("rect", { class: "pf-gap-hit", "data-seq": r.seqId, x: X(i) - band / 2, y: plotTop - 8, width: band, height: plotBottom - plotTop + 46 });
    hit.append(svgEl("title", {}, [`Show ${r.seqId}`]));
    hit.addEventListener("click", () => {
      onPick(r.seqId);
    });
    svg.append(hit);
  });
  const missing = variants.filter((v) => !rows.some((r) => r.cells.some((c) => c.variant === v && c.gap !== null)));
  return el("div", { class: "pf-gap-wrap" }, [
    // on narrow screens the chart keeps a readable size and scrolls sideways (keyboard: focus, arrows)
    el("div", { class: "pf-gap-scroll", role: "region", tabindex: 0, "aria-label": "Gap chart, scrolls sideways on small screens" }, [svg]),
    el("p", { class: "pf-help" }, [
      "Mean final energy minus the best-known energy (lower is better; 0 means every run reached it). Each method has its own marker shape. Click a column, or a benchmark in the table, to see it below.",
    ]),
    missing.length > 0 ? el("p", { class: "pf-help pf-gap-missing" }, [`Not drawn (no valid fold, NA): ${missing.join(", ")}.`]) : null,
  ]);
}

function table(caption: string, head: string[], rows: (string | Node)[][], bestRows: boolean[] = []): HTMLElement {
  return el("div", { class: "pf-table-wrap", role: "region", tabindex: 0, "aria-label": caption }, [
    el("table", { class: "pf-results-table" }, [
      el("caption", { class: "pf-visually-hidden" }, [caption]),
      el("thead", {}, [el("tr", {}, head.map((h) => el("th", { scope: "col" }, [h])))]),
      el("tbody", {}, rows.map((r, i) =>
        el("tr", { class: bestRows.at(i) ? "pf-best" : null }, r.map((c, j) => (j === 0 ? el("th", { scope: "row" }, [c]) : el("td", {}, [c])))))),
    ]),
  ]);
}

const OVERVIEW_CAPTION = "Every benchmark: mean final energy, gap to the best-known energy and runs that reached it";

/** Every benchmark of the study, one row each; the row button selects it. */
function overviewTable(rows: readonly OverviewRow[], selected: string, onPick: (seqId: string) => void): HTMLElement {
  const variants = variantsOf(rows);
  const body = rows.map((r) => {
    const current = r.seqId === selected;
    const pick = el("button", { type: "button", class: "pf-pick", "data-seq": r.seqId, "aria-label": `Show ${r.seqId}`, "aria-current": current ? "true" : null }, [r.seqId]);
    pick.addEventListener("click", () => {
      onPick(r.seqId);
    });
    return el("tr", { class: current ? "pf-selected" : null }, [
      el("th", { scope: "row" }, [el("div", { class: "pf-pick-cell" }, [pick, el("span", { class: "pf-pick-meta" }, [`n = ${String(r.n)} · best known ${formatEnergy(r.bestKnown)}`])])]),
      ...variants.map((v) => {
        const cell = r.cells.find((c) => c.variant === v);
        if (!cell) return el("td", {}, ["NA"]);
        const best = r.bestVariants.includes(v);
        return el("td", { class: best ? "pf-best-cell" : null }, [
          el("span", { class: "pf-ov-mean" }, [cell.mean === null ? "NA" : formatEnergy(Math.round(cell.mean * 10) / 10)]),
          best ? el("span", { class: "pf-best-pill" }, ["Best"]) : null,
          el("span", { class: "pf-ov-sub" }, [`gap ${cell.gap === null ? "NA" : gapText(cell.gap)} · ${cell.success}`]),
        ]);
      }),
    ]);
  });
  return el("div", { class: "pf-table-wrap pf-overview", role: "region", tabindex: 0, "aria-label": OVERVIEW_CAPTION }, [
    el("table", { class: "pf-results-table" }, [
      el("caption", { class: "pf-visually-hidden" }, [OVERVIEW_CAPTION]),
      el("thead", {}, [el("tr", {}, [el("th", { scope: "col" }, ["Benchmark"]), ...variants.map((v) => el("th", { scope: "col" }, [v]))])]),
      el("tbody", {}, body),
    ]),
  ]);
}

function segmented<T extends string>(cls: string, label: string, options: readonly { value: T; text: string }[], current: T, onPick: (v: T) => void): HTMLElement {
  return el("div", { class: `pf-seg ${cls}`, role: "group", "aria-label": label }, options.map((o) => {
    const b = el("button", { type: "button", "aria-pressed": String(o.value === current) }, [o.text]);
    b.addEventListener("click", () => {
      if (o.value !== current) onPick(o.value);
    });
    return b;
  }));
}

/** The replay on screen: owns its timer and 3D views. */
interface Shown {
  stop(): void;
  dispose(): void;
}

interface RacePanel {
  element: HTMLElement;
  show(evals: number): void;
  dispose(): void;
}

type Kind = "median" | "best";
const KINDS: readonly { value: Kind; text: string }[] = [{ value: "median", text: "Median run" }, { value: "best", text: "Best run" }];
const FALLBACK_STUDY: Study = { key: "2d", label: "2D main study", summary: ["main_2d"], traces: ["main_2d"], defaultSeq: "S1-1" };

/** `motion`: false while the user drags the scrub bar, so folds follow the bar without lag. */
function racePanel(trace: Trace, motion: () => boolean): RacePanel {
  const { meta } = trace;
  const color = colorOf(meta.algorithm);
  const energyNode = el("span", { class: "pf-energy-value" });
  const contactsNode = el("span", { class: "pf-contacts-line" });
  const foldArea = el("div", { class: "pf-fold-area" });
  const conv = el("div", { class: "pf-conv-slot" });
  const heat = el("div", { class: "pf-heat-slot" });
  const view3d: Fold3DLike | null = meta.dim === 3 ? createFold3D(`3D fold of ${String(meta.sequence.length)} residues`, { motion }) : null;
  const view2d = meta.dim === 2 ? createFold2DView({ motion }) : null; // beads glide between folds (PFOLD-DOM-026)
  let lastKey = "";
  let lastFrame = -1;
  const show = (evals: number): void => {
    const i = frameAtEvals(trace, evals);
    if (i === lastFrame) return;
    lastFrame = i;
    const s = replayState(trace, i);
    energyNode.textContent = formatEnergy(s.energy);
    contactsNode.textContent = s.fold ? `${String(s.fold.contacts.length)} H–H contact${s.fold.contacts.length === 1 ? "" : "s"}` : "No valid fold yet";
    const key = s.fold ? `${String(s.energy)}|${s.frame.best_moves ?? ""}` : "none";
    if (key !== lastKey) {
      lastKey = key;
      if (!s.fold) foldArea.replaceChildren();
      else if (view2d) {
        view2d.setFold(s.fold.coords, s.fold.contacts, meta.sequence, fold2dLabel(meta.sequence.length, s.fold.contacts.length));
        if (!foldArea.contains(view2d.element)) foldArea.replaceChildren(view2d.element);
      } else if (view3d) {
        view3d.setFold(s.fold.coords, s.fold.contacts, meta.sequence);
        if (!foldArea.contains(view3d.element)) foldArea.replaceChildren(view3d.element);
      }
    }
    conv.replaceChildren(renderConvergence(convergenceModel({ points: s.points, now: s.frame.evals, budget: meta.budget, bestKnown: meta.best_known }), color));
    heat.replaceChildren(s.frame.matrix.length > 0 ? renderHeatmap(heatmapModel(s.frame.matrix, meta.dim), color, "Internals") : el("span"));
  };
  const element = el("article", { class: `pf-panel ${cssClass(meta.algorithm)}`, "data-status": "finished", "data-algorithm": meta.algorithm }, [
    el("div", { class: "pf-topbar" }),
    el("div", { class: "pf-panel-head" }, [el("h3", { class: "pf-panel-title" }, [meta.algorithm]), el("span", { class: "pf-panel-lattice" }, [`${meta.seq_id} · ${meta.kind} run · seed ${String(meta.seed)}`])]),
    el("div", { class: "pf-energy" }, [el("div", {}, [el("div", { class: "pf-energy-label" }, ["Best energy so far"]), energyNode]), el("div", { class: "pf-energy-side" }, [contactsNode])]),
    foldArea,
    el("div", { class: "pf-charts" }, [
      el("div", { class: "pf-conv-block" }, [el("div", { class: "pf-caption" }, ["Best energy vs evaluations"]), conv]),
      el("div", { class: "pf-heat-block" }, [el("div", { class: "pf-caption pf-heat-caption" }, ["Internals"]), heat]),
    ]),
  ]);
  return {
    element,
    show,
    dispose: () => {
      view3d?.dispose();
      view2d?.dispose();
    },
  };
}

/** Every panel at the same evaluation count, driven by one Play button and one scrub bar. */
function showRace(stage: HTMLElement, traces: readonly Trace[]): Shown {
  const budget = Math.max(...traces.map((t) => t.meta.budget));
  let scrubbing = false; // dragging the bar jumps; Play animates
  const panels = traces.map((t) => racePanel(t, () => !scrubbing && motionAllowed()));
  const status = el("span", { class: "pf-replay-status" });
  const scrub = el("input", { type: "range", min: 0, max: STEPS, value: STEPS, class: "pf-scrub", "aria-label": "Replay position in evaluations" });
  const play = el("button", { type: "button", class: "pf-btn pf-play" }, [icon("play"), "Play"]);
  let timer: ReturnType<typeof setInterval> | null = null;
  const show = (pos: number): void => {
    const evals = Math.round((pos / STEPS) * budget);
    for (const p of panels) p.show(evals);
    const where = `${fmtInt(evals)} / ${fmtInt(budget)} evaluations`;
    status.textContent = where;
    scrub.value = String(pos);
    scrub.setAttribute("aria-valuetext", where);
  };
  const setPlaying = (playing: boolean): void => {
    play.replaceChildren(icon(playing ? "pause" : "play"), playing ? "Pause" : "Play");
  };
  const stop = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    setPlaying(false);
  };
  scrub.addEventListener("input", () => {
    stop();
    scrubbing = true;
    show(Number(scrub.value));
  });
  play.addEventListener("click", () => {
    if (timer !== null) {
      stop();
      return;
    }
    let pos = Number(scrub.value) >= STEPS ? 0 : Number(scrub.value);
    scrubbing = false;
    setPlaying(true);
    timer = setInterval(() => {
      show(pos);
      pos += 1;
      if (pos > STEPS) stop();
    }, FRAME_MS);
  });
  stage.replaceChildren(
    el("div", { class: "pf-progress pf-replay-controls" }, [el("div", { class: "pf-replay-row" }, [play, scrub]), status]),
    el("div", { class: "pf-panel-grid" }, panels.map((p) => p.element)),
  );
  show(STEPS);
  return {
    stop,
    dispose: () => {
      for (const p of panels) p.dispose();
    },
  };
}

export function mountResults(fetchJson: FetchJson, benchmarks: readonly Benchmark[]): HTMLElement {
  const root = el("div", { class: "pf-results" });
  const switcher = el("div", { class: "pf-res-switch" });
  const overview = el("section", { class: "pf-card pf-res-overview" });
  const dashboard = el("section", { class: "pf-dashboard" });
  const replay = el("section", { class: "pf-replay" });
  let summary: Summary | null = null;
  let study: Study = STUDIES[0] ?? FALLBACK_STUDY;
  let selected = study.defaultSeq;
  let kind: Kind = "median";
  const indexes = new Map<string, TraceRef[]>();
  let generation = 0; // bumped by every new selection; stale async work checks it and stops
  let shown: Shown | null = null;

  root.append(
    el("div", { class: "pf-intro" }, [
      el("h1", {}, ["Paper results"]),
      el("p", { class: "pf-lead" }, [
        "The experiments behind the paper: every method ran 30 times on each benchmark with the same evaluation budget. Every number and replay here is loaded from the experiment files; nothing is typed in by hand.",
      ]),
    ]),
    switcher,
    overview,
    dashboard,
    replay,
  );

  const release = (): void => {
    shown?.stop();
    shown?.dispose();
    shown = null;
  };
  window.addEventListener("hashchange", () => {
    if (location.hash !== "#results") shown?.stop(); // leaving the tab stops the animation
  });
  const alert = (text: string): HTMLElement => el("p", { role: "alert", class: "pf-res-alert" }, [text]);
  /** Rebuilding a control drops focus to <body>; put it back on the control the user just used. */
  const refocus = (selector: string): void => {
    root.querySelector<HTMLElement>(selector)?.focus();
  };

  function render(): void {
    const exp = summaryExperiment(summary, study);
    switcher.replaceChildren(
      segmented("pf-res-study", "Study", STUDIES.map((s) => ({ value: s.key, text: s.label })), study.key, (key) => {
        study = STUDIES.find((s) => s.key === key) ?? study;
        selected = study.defaultSeq;
        render();
        refocus(".pf-res-study button[aria-pressed='true']");
      }),
    );
    const rows = exp ? overviewRows(summary, exp, benchmarks) : [];
    if (!exp || rows.length === 0) {
      ++generation;
      release();
      overview.replaceChildren(alert("The results of this study could not be loaded."));
      dashboard.replaceChildren();
      replay.replaceChildren();
      return;
    }
    if (!rows.some((r) => r.seqId === selected)) selected = rows[0]?.seqId ?? selected;
    const pick = (seqId: string): void => {
      if (seqId === selected) return;
      const fromTable = document.activeElement instanceof HTMLElement && document.activeElement.matches(".pf-pick");
      selected = seqId;
      render();
      if (fromTable) refocus(`.pf-pick[data-seq="${CSS.escape(seqId)}"]`);
    };
    const methods = variantsOf(rows).join(", ");
    overview.replaceChildren(
      el("h2", {}, [`${study.label}: every benchmark`]),
      el("p", { class: "pf-help" }, [`${methods} on ${String(rows.length)} benchmarks, ordered by length.`]),
      gapChart(rows, selected, pick),
      overviewTable(rows, selected, pick),
    );
    renderDashboard(exp);
    void renderReplay();
  }

  function renderDashboard(exp: string): void {
    const bench = benchmarks.find((b) => b.id === selected);
    const rows = summaryRows(summary, exp, selected);
    const pairs = pairRows(summary, exp, selected);
    const runs = rows[0]?.runs ?? 0;
    const title = bench ? `${selected} · n = ${String(bench.length)} · best known ${formatEnergy(bench.best_known_energy)}` : selected;
    dashboard.replaceChildren(
      el("h2", {}, [title]),
      el("p", { class: "pf-help" }, [`${String(runs)} runs per method.`]),
      table(
        `Final energies on ${selected}`,
        ["Method", "Best", "Mean ± sd", "Median", "Worst", "Reached best known", "Evals to best (successes)", "Mean runtime"],
        rows.map((r) => [r.algorithm, r.best, el("span", {}, [r.isBestMean ? el("span", { class: "pf-best-pill" }, ["Best mean"]) : null, r.mean]), r.median, r.worst, r.success, r.evalsToBest, r.runtime]),
        rows.map((r) => r.isBestMean),
      ),
      rangePlot(summary, exp, selected, bench?.best_known_energy ?? null),
      el("h3", {}, ["Pairwise comparison"]),
      table(`Pairwise tests on ${selected}`, ["Pair", "p (Holm-corrected)", "A₁₂", "Result"], pairs.map((p) => [p.pair, p.p, p.a12, p.verdict])),
      el("p", { class: "pf-help" }, [
        "A₁₂ is the probability that the first method's run ends lower than the second's (0.5 = no difference). Significance at 0.05 after Holm correction over all tests of the study.",
      ]),
    );
  }

  async function loadIndex(name: string): Promise<TraceRef[] | null> {
    const cached = indexes.get(name);
    if (cached) return cached;
    const refs = parseIndex(await fetchJson(`traces/${name}/index.json`));
    if (refs) indexes.set(name, refs); // only successful reads are cached
    return refs;
  }

  async function fetchTrace(ref: TraceRef): Promise<Trace | null> {
    try {
      const trace = parseTrace(await fetchJson(ref.file));
      return trace?.meta.algorithm === ref.algorithm && trace.meta.dim === ref.dim && trace.meta.seq_id === ref.seq_id ? trace : null;
    } catch {
      return null;
    }
  }

  async function renderReplay(): Promise<void> {
    const gen = ++generation;
    release();
    const seq = selected;
    const kindSwitch = segmented("pf-res-kind", "Recorded run", KINDS, kind, (k) => {
      kind = k;
      void renderReplay();
      refocus(".pf-res-kind button[aria-pressed='true']");
    });
    const stage = el("div", { class: "pf-replay-stage" }, [el("p", { class: "pf-help" }, ["Loading the recorded runs…"])]);
    replay.replaceChildren(
      el("h2", {}, [`Replay: the race on ${seq}`]),
      kindSwitch,
      el("p", { class: "pf-help" }, [
        `The ${kind} of each method's 30 runs, re-run from its seed and recorded frame by frame. All panels show the same number of evaluations.`,
      ]),
      stage,
    );
    let lists: (TraceRef[] | null)[];
    try {
      lists = await Promise.all(study.traces.map(loadIndex));
    } catch {
      lists = [null];
    }
    if (gen !== generation) return;
    if (lists.some((l) => l === null)) {
      stage.replaceChildren(alert("The list of recorded runs could not be loaded."));
      return;
    }
    const refs = lists
      .flatMap((l) => l ?? [])
      .filter((r) => r.seq_id === seq && r.kind === kind)
      .sort((a, b) => variantRank(a.algorithm) - variantRank(b.algorithm));
    if (refs.length === 0) {
      stage.replaceChildren(el("p", { class: "pf-help" }, ["No recorded runs for this benchmark."]));
      return;
    }
    const traces = await Promise.all(refs.map(fetchTrace));
    if (gen !== generation) return; // a newer selection is already loading or shown
    const loaded = traces.filter((t): t is Trace => t !== null);
    if (loaded.length !== traces.length) {
      stage.replaceChildren(alert("A recording could not be loaded."));
      return;
    }
    shown = showRace(stage, loaded);
  }

  void (async () => {
    try {
      summary = parseSummary(await fetchJson("summary.json"));
    } catch {
      summary = null;
    }
    if (!summary) {
      overview.replaceChildren(alert("The results could not be loaded. Reload the page to try again."));
      return;
    }
    render();
  })();

  return root;
}
