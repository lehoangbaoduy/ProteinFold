// Paper-results tab (PRD FR-W1 replay, FR-W2 dashboard; PFOLD-DOM-016). Loads the files written
// by hpfold_tools.export_web and draws them with the Live solver's components.

import { fmtInt } from "../app/format";
import { formatEnergy, type Benchmark } from "../solver/options";
import { convergenceModel, renderConvergence } from "../views/convergence";
import { el, icon, svgEl } from "../views/dom";
import { fold2dLabel, fold2dModel, renderFold2D } from "../views/fold2d";
import { createFold3D, type Fold3DLike } from "../views/fold3d";
import { heatmapModel, renderHeatmap } from "../views/heatmap";
import type { Algorithm } from "../worker/protocol";
import {
  pairRows,
  parseIndex,
  parseSummary,
  parseTrace,
  replayState,
  summaryRows,
  variantRank,
  type Summary,
  type Trace,
  type TraceRef,
} from "./results";

export type FetchJson = (path: string) => Promise<unknown>;

const EXPERIMENTS = [
  { name: "main_2d", label: "2D main study" },
  { name: "ext_3d", label: "3D extension" },
];
const FRAME_MS = 60;

function colorOf(a: Algorithm): string {
  switch (a) {
    case "GA":
      return "#0072B2";
    case "ACO":
      return "#D55E00";
    case "PSO":
      return "#009E73";
  }
}

/** Range plot from the summary: worst..best bar, median tick, mean dot (all from summary.json). */
export function rangePlot(summary: Summary | null, experiment: string, seqId: string, bestKnown: number | null): HTMLElement {
  const entries = (summary?.experiments.get(experiment)?.summary ?? [])
    .filter((s) => s.seq_id === seqId && s.best !== null && s.worst !== null)
    .sort((a, b) => variantRank(a.variant) - variantRank(b.variant));
  if (entries.length === 0) return el("p", { class: "pf-help" }, ["No valid folds to plot."]);
  const lo = Math.min(...entries.map((e) => e.best ?? 0), bestKnown ?? 0) - 1;
  const hi = Math.max(...entries.map((e) => e.worst ?? 0)) + 1;
  const W = 600;
  const rowH = 40;
  const H = entries.length * rowH + 30;
  const X = (v: number): number => 90 + ((hi - v) / (hi - lo)) * (W - 110); // lower energy to the right
  const svg = svgEl("svg", { viewBox: `0 0 ${String(W)} ${String(H)}`, class: "pf-range", role: "img", "aria-label": `Final energies over 30 runs for ${seqId}: worst to best range, median and mean per algorithm` });
  if (bestKnown !== null) {
    svg.append(svgEl("line", { class: "pf-conv-ref", x1: X(bestKnown), x2: X(bestKnown), y1: 4, y2: H - 22 }), svgEl("text", { x: X(bestKnown), y: H - 6, "text-anchor": "middle", class: "pf-range-text" }, [`best known ${formatEnergy(bestKnown)}`]));
  }
  entries.forEach((e, i) => {
    const y = 20 + i * rowH;
    const color = ["GA", "ACO", "PSO"].includes(e.variant) ? colorOf(e.variant as Algorithm) : "#474E59";
    svg.append(
      svgEl("text", { x: 4, y: y + 5, class: "pf-range-label" }, [e.variant]),
      svgEl("line", { x1: X(e.worst ?? 0), x2: X(e.best ?? 0), y1: y, y2: y, stroke: color, "stroke-width": 6, "stroke-linecap": "round" }),
      svgEl("line", { x1: X(e.median ?? 0), x2: X(e.median ?? 0), y1: y - 10, y2: y + 10, stroke: "#1A1D21", "stroke-width": 2 }),
      svgEl("circle", { cx: X(e.mean ?? 0), cy: y, r: 5, fill: "#FFFFFF", stroke: "#1A1D21", "stroke-width": 2 }),
    );
  });
  return el("div", { class: "pf-range-wrap" }, [
    svg,
    el("p", { class: "pf-help" }, ["Bar: worst to best of 30 runs. Tick: median. Circle: mean. Lower energy is to the right."]),
  ]);
}

function table(head: string[], rows: (string | Node)[][], bestRows: boolean[] = []): HTMLElement {
  return el("div", { class: "pf-table-wrap" }, [
    el("table", { class: "pf-results-table" }, [
      el("thead", {}, [el("tr", {}, head.map((h) => el("th", { scope: "col" }, [h])))]),
      el("tbody", {}, rows.map((r, i) => el("tr", { class: bestRows.at(i) ? "pf-best" : null }, r.map((c, j) => (j === 0 ? el("th", { scope: "row" }, [c]) : el("td", {}, [c])))))),
    ]),
  ]);
}

export function mountResults(fetchJson: FetchJson, benchmarks: readonly Benchmark[]): HTMLElement {
  const root = el("div", { class: "pf-results" });
  const expSelect = el("select", { id: "pf-res-exp", class: "pf-select" }, EXPERIMENTS.map((e) => el("option", { value: e.name }, [e.label])));
  const seqSelect = el("select", { id: "pf-res-seq", class: "pf-select" });
  const dashboard = el("div", { class: "pf-dashboard" });
  const replay = el("section", { class: "pf-replay" });
  let summary: Summary | null = null;
  const indexes = new Map<string, TraceRef[]>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let view3d: Fold3DLike | null = null;

  root.append(
    el("div", { class: "pf-intro" }, [
      el("h1", {}, ["Paper results"]),
      el("p", { class: "pf-lead" }, [
        "The experiments behind the paper: every algorithm ran 30 times on each benchmark with the same evaluation budget. Every number and replay here is loaded from the experiment files; nothing is typed in by hand.",
      ]),
    ]),
    el("div", { class: "pf-card pf-res-controls" }, [
      el("div", { class: "pf-field" }, [el("label", { for: "pf-res-exp" }, ["Experiment"]), expSelect]),
      el("div", { class: "pf-field pf-grow" }, [el("label", { for: "pf-res-seq" }, ["Benchmark"]), seqSelect]),
    ]),
    dashboard,
    replay,
  );

  const stop = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };

  function benchmarkOf(id: string): Benchmark | undefined {
    return benchmarks.find((b) => b.id === id);
  }

  function fillSequences(): void {
    const ids = [...new Set((summary?.experiments.get(expSelect.value)?.summary ?? []).map((s) => s.seq_id))].sort(
      (a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]),
    );
    seqSelect.replaceChildren(
      ...ids.map((id) => {
        const b = benchmarkOf(id);
        const label = b ? `${id} · n = ${String(b.length)} · best known ${formatEnergy(b.best_known_energy)}` : id;
        return el("option", { value: id }, [label]);
      }),
    );
  }

  function renderDashboard(): void {
    const exp = expSelect.value;
    const seq = seqSelect.value;
    const bench = benchmarkOf(seq);
    const rows = summaryRows(summary, exp, seq);
    const pairs = pairRows(summary, exp, seq);
    dashboard.replaceChildren(
      el("h2", {}, [`${seq} · 30 runs per algorithm`]),
      table(
        ["Algorithm", "Best", "Mean ± sd", "Median", "Worst", "Reached best known", "Evals to best (successes)", "Mean runtime"],
        rows.map((r) => [r.algorithm, r.best, r.mean, r.median, r.worst, r.success, r.evalsToBest, r.runtime]),
        rows.map((r) => r.isBestMean),
      ),
      rangePlot(summary, exp, seq, bench?.best_known_energy ?? null),
      el("h3", {}, ["Pairwise comparison"]),
      table(["Pair", "p (Holm-corrected)", "A₁₂", "Result"], pairs.map((p) => [p.pair, p.p, p.a12, p.verdict])),
      el("p", { class: "pf-help" }, ["A₁₂ is the probability that the first algorithm's run ends lower than the second's (0.5 = no difference). Significance at 0.05 after Holm correction over all tests of the experiment."]),
    );
  }

  async function renderReplay(): Promise<void> {
    stop();
    view3d?.dispose();
    view3d = null;
    const exp = expSelect.value;
    let refs = indexes.get(exp);
    if (!refs) {
      refs = parseIndex(await fetchJson(`traces/${exp}/index.json`)) ?? [];
      indexes.set(exp, refs);
    }
    const choices = refs.filter((r) => r.seq_id === seqSelect.value);
    const pick = el("select", { id: "pf-res-run", class: "pf-select" }, choices.map((r, i) =>
      el("option", { value: String(i) }, [`${r.algorithm} · ${r.kind} run (seed ${String(r.seed)}, final ${formatEnergy(r.best_energy)})`])));
    const stage = el("div", { class: "pf-replay-stage" });
    replay.replaceChildren(
      el("h2", {}, ["Replay a recorded run"]),
      el("p", { class: "pf-help" }, ["The best and the median of the 30 runs, re-run from their seeds and recorded frame by frame."]),
      el("div", { class: "pf-field" }, [el("label", { for: "pf-res-run" }, ["Run"]), pick]),
      stage,
    );
    const load = async (): Promise<void> => {
      stop();
      const ref = choices[Number(pick.value)];
      if (!ref) return;
      const trace = parseTrace(await fetchJson(ref.file));
      if (!trace) {
        stage.replaceChildren(el("p", { role: "alert" }, ["This recording could not be read."]));
        return;
      }
      showTrace(stage, trace);
    };
    pick.addEventListener("change", () => {
      void load();
    });
    await load();
  }

  function showTrace(stage: HTMLElement, trace: Trace): void {
    const { meta } = trace;
    const energyNode = el("span", { class: "pf-energy-value" });
    const contactsNode = el("span", { class: "pf-contacts-line" });
    const foldArea = el("div", { class: "pf-fold-area" });
    const conv = el("div", { class: "pf-conv-slot" });
    const heat = el("div", { class: "pf-heat-slot" });
    const status = el("span", { class: "pf-replay-status", "aria-live": "off" });
    const scrub = el("input", { type: "range", min: 0, max: trace.frames.length - 1, value: trace.frames.length - 1, class: "pf-scrub", "aria-label": "Replay position" });
    const play = el("button", { type: "button", class: "pf-btn pf-play" }, [icon("play"), "Play"]);
    const color = colorOf(meta.algorithm);
    view3d?.dispose();
    view3d = meta.dim === 3 ? createFold3D(`3D fold of ${String(meta.sequence.length)} residues`) : null;
    let lastKey = "";
    const show = (i: number): void => {
      const s = replayState(trace, i);
      energyNode.textContent = formatEnergy(s.energy);
      contactsNode.textContent = s.fold ? `${String(s.fold.contacts.length)} H–H contact${s.fold.contacts.length === 1 ? "" : "s"}` : "No valid fold yet";
      const key = s.fold ? `${String(s.energy)}|${s.frame.best_moves ?? ""}` : "none";
      if (key !== lastKey) {
        lastKey = key;
        if (!s.fold) foldArea.replaceChildren();
        else if (meta.dim === 2) foldArea.replaceChildren(renderFold2D(fold2dModel(s.fold.coords, s.fold.contacts, meta.sequence), fold2dLabel(meta.sequence.length, s.fold.contacts.length)));
        else if (view3d) {
          view3d.setFold(s.fold.coords, s.fold.contacts, meta.sequence);
          if (!foldArea.contains(view3d.element)) foldArea.replaceChildren(view3d.element);
        }
      }
      conv.replaceChildren(renderConvergence(convergenceModel({ points: s.points, now: s.frame.evals, budget: meta.budget, bestKnown: meta.best_known }), color));
      heat.replaceChildren(s.frame.matrix.length > 0 ? renderHeatmap(heatmapModel(s.frame.matrix, meta.dim), color, "Internals") : el("span"));
      status.textContent = `${fmtInt(s.frame.evals)} / ${fmtInt(meta.budget)} evaluations · frame ${String(i + 1)} of ${String(trace.frames.length)}`;
      scrub.value = String(i);
    };
    scrub.addEventListener("input", () => {
      stop();
      setPlay(false);
      show(Number(scrub.value));
    });
    const setPlay = (playing: boolean): void => {
      play.replaceChildren(icon(playing ? "pause" : "play"), playing ? "Pause" : "Play");
    };
    play.addEventListener("click", () => {
      if (timer !== null) {
        stop();
        setPlay(false);
        return;
      }
      let i = Number(scrub.value) >= trace.frames.length - 1 ? 0 : Number(scrub.value);
      setPlay(true);
      timer = setInterval(() => {
        show(i);
        i += 1;
        if (i >= trace.frames.length) {
          stop();
          setPlay(false);
        }
      }, FRAME_MS);
    });
    stage.replaceChildren(
      el("article", { class: `pf-panel pf-${meta.algorithm.toLowerCase()}`, "data-status": "finished" }, [
        el("div", { class: "pf-topbar" }),
        el("div", { class: "pf-panel-head" }, [el("h3", { class: "pf-panel-title" }, [meta.algorithm]), el("span", { class: "pf-panel-lattice" }, [`${meta.seq_id} · ${meta.kind} run · seed ${String(meta.seed)}`])]),
        el("div", { class: "pf-energy" }, [el("div", {}, [el("div", { class: "pf-energy-label" }, ["Best energy so far"]), energyNode]), el("div", { class: "pf-energy-side" }, [contactsNode])]),
        foldArea,
        el("div", { class: "pf-charts" }, [
          el("div", { class: "pf-conv-block" }, [el("div", { class: "pf-caption" }, ["Best energy vs evaluations"]), conv]),
          el("div", { class: "pf-heat-block" }, [el("div", { class: "pf-caption pf-heat-caption" }, ["Internals"]), heat]),
        ]),
        el("div", { class: "pf-progress pf-replay-controls" }, [el("div", { class: "pf-replay-row" }, [play, scrub]), status]),
      ]),
    );
    show(trace.frames.length - 1);
  }

  async function refresh(): Promise<void> {
    renderDashboard();
    await renderReplay();
  }

  expSelect.addEventListener("change", () => {
    fillSequences();
    void refresh();
  });
  seqSelect.addEventListener("change", () => {
    void refresh();
  });

  void (async () => {
    summary = parseSummary(await fetchJson("summary.json"));
    if (!summary) {
      dashboard.replaceChildren(el("p", { role: "alert" }, ["The results could not be loaded."]));
      return;
    }
    fillSequences();
    await refresh();
  })();

  return root;
}
