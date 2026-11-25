// Paper-results tab (PRD FR-W1 replay, FR-W2 dashboard; PFOLD-DOM-016). Loads the files written
// by hpfold_tools.export_web and draws them with the Live solver's components.
//
// Lifecycle: every load carries a generation number and is dropped if a newer selection has
// started since (an older fetch that resolves last can never replace the newer view); each shown
// trace owns its timer and 3D view and releases them when it is replaced or the tab is left.

import { fmtInt } from "../app/format";
import { formatEnergy, type Benchmark } from "../solver/options";
import { convergenceModel, renderConvergence } from "../views/convergence";
import { el, icon, svgEl } from "../views/dom";
import { fold2dLabel, fold2dModel, renderFold2D } from "../views/fold2d";
import { createFold3D, type Fold3DLike } from "../views/fold3d";
import { heatmapModel, renderHeatmap } from "../views/heatmap";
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

function colorOf(a: string): string {
  if (a === "GA") return "#0072B2";
  if (a === "ACO") return "#D55E00";
  if (a === "PSO") return "#009E73";
  return "#474E59";
}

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

/** A trace on screen: owns its timer and 3D view. */
interface Shown {
  stop(): void;
  dispose(): void;
}

export function mountResults(fetchJson: FetchJson, benchmarks: readonly Benchmark[]): HTMLElement {
  const root = el("div", { class: "pf-results" });
  const expSelect = el("select", { id: "pf-res-exp", class: "pf-select" }, EXPERIMENTS.map((e) => el("option", { value: e.name }, [e.label])));
  const seqSelect = el("select", { id: "pf-res-seq", class: "pf-select" });
  const dashboard = el("div", { class: "pf-dashboard" });
  const replay = el("section", { class: "pf-replay" });
  let summary: Summary | null = null;
  const indexes = new Map<string, TraceRef[]>();
  let generation = 0; // bumped by every new selection; stale async work checks it and stops
  let shown: Shown | null = null;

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

  const release = (): void => {
    shown?.stop();
    shown?.dispose();
    shown = null;
  };
  // leaving the tab stops the animation (the view stays built for when the user comes back)
  window.addEventListener("hashchange", () => {
    if (location.hash !== "#results") shown?.stop();
  });

  const alert = (text: string): HTMLElement => el("p", { role: "alert", class: "pf-res-alert" }, [text]);

  function fillSequences(): void {
    const ids = [...new Set((summary?.experiments.get(expSelect.value)?.summary ?? []).map((s) => s.seq_id))].sort(
      (a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]),
    );
    seqSelect.replaceChildren(
      ...ids.map((id) => {
        const b = benchmarks.find((x) => x.id === id);
        return el("option", { value: id }, [b ? `${id} · n = ${String(b.length)} · best known ${formatEnergy(b.best_known_energy)}` : id]);
      }),
    );
  }

  function renderDashboard(): void {
    const exp = expSelect.value;
    const seq = seqSelect.value;
    const bench = benchmarks.find((b) => b.id === seq);
    const rows = summaryRows(summary, exp, seq);
    const pairs = pairRows(summary, exp, seq);
    const runs = rows[0]?.runs ?? 0;
    dashboard.replaceChildren(
      el("h2", {}, [`${seq} · ${String(runs)} runs per algorithm`]),
      table(
        `Final energies on ${seq}`,
        ["Algorithm", "Best", "Mean ± sd", "Median", "Worst", "Reached best known", "Evals to best (successes)", "Mean runtime"],
        rows.map((r) => [r.algorithm, r.best, el("span", {}, [r.isBestMean ? el("span", { class: "pf-best-pill" }, ["Best mean"]) : null, r.mean]), r.median, r.worst, r.success, r.evalsToBest, r.runtime]),
        rows.map((r) => r.isBestMean),
      ),
      rangePlot(summary, exp, seq, bench?.best_known_energy ?? null),
      el("h3", {}, ["Pairwise comparison"]),
      table(`Pairwise tests on ${seq}`, ["Pair", "p (Holm-corrected)", "A₁₂", "Result"], pairs.map((p) => [p.pair, p.p, p.a12, p.verdict])),
      el("p", { class: "pf-help" }, [
        "A₁₂ is the probability that the first algorithm's run ends lower than the second's (0.5 = no difference). Significance at 0.05 after Holm correction over all tests of the experiment.",
      ]),
    );
  }

  async function loadIndex(exp: string): Promise<TraceRef[] | null> {
    const cached = indexes.get(exp);
    if (cached) return cached;
    const refs = parseIndex(await fetchJson(`traces/${exp}/index.json`));
    if (refs) indexes.set(exp, refs); // only successful reads are cached
    return refs;
  }

  async function renderReplay(): Promise<void> {
    const gen = ++generation;
    release();
    const exp = expSelect.value;
    const seq = seqSelect.value;
    let refs: TraceRef[] | null = null;
    try {
      refs = await loadIndex(exp);
    } catch {
      refs = null;
    }
    if (gen !== generation) return;
    if (!refs) {
      replay.replaceChildren(el("h2", {}, ["Replay a recorded run"]), alert("The list of recorded runs could not be loaded."));
      return;
    }
    const choices = refs.filter((r) => r.seq_id === seq);
    if (choices.length === 0) {
      replay.replaceChildren(el("h2", {}, ["Replay a recorded run"]), el("p", { class: "pf-help" }, ["No recorded runs for this benchmark."]));
      return;
    }
    const pick = el("select", { id: "pf-res-run", class: "pf-select" }, choices.map((r, i) =>
      el("option", { value: String(i) }, [`${r.algorithm} · ${r.kind} run (seed ${String(r.seed)}, final ${formatEnergy(r.best_energy)})`])));
    const stage = el("div", { class: "pf-replay-stage" });
    replay.replaceChildren(
      el("h2", {}, ["Replay a recorded run"]),
      el("p", { class: "pf-help" }, ["The best and the median of the runs, re-run from their seeds and recorded frame by frame."]),
      el("div", { class: "pf-field" }, [el("label", { for: "pf-res-run" }, ["Run"]), pick]),
      stage,
    );
    const load = async (): Promise<void> => {
      const mine = ++generation;
      release();
      const ref = choices[Number(pick.value)];
      if (!ref) return;
      let trace: Trace | null = null;
      try {
        trace = parseTrace(await fetchJson(ref.file));
      } catch {
        trace = null;
      }
      if (mine !== generation) return; // a newer selection is already loading or shown
      if (!trace || trace.meta.algorithm !== ref.algorithm || trace.meta.dim !== ref.dim || trace.meta.seq_id !== ref.seq_id) {
        stage.replaceChildren(alert("This recording could not be loaded."));
        return;
      }
      shown = showTrace(stage, trace);
    };
    pick.addEventListener("change", () => {
      void load();
    });
    await load();
  }

  function showTrace(stage: HTMLElement, trace: Trace): Shown {
    const { meta } = trace;
    const last = trace.frames.length - 1;
    const color = colorOf(meta.algorithm);
    const energyNode = el("span", { class: "pf-energy-value" });
    const contactsNode = el("span", { class: "pf-contacts-line" });
    const foldArea = el("div", { class: "pf-fold-area" });
    const conv = el("div", { class: "pf-conv-slot" });
    const heat = el("div", { class: "pf-heat-slot" });
    const status = el("span", { class: "pf-replay-status" });
    const scrub = el("input", { type: "range", min: 0, max: last, value: last, class: "pf-scrub", "aria-label": "Replay position" });
    const play = el("button", { type: "button", class: "pf-btn pf-play", "aria-pressed": "false" }, [icon("play"), "Play"]);
    const view3d: Fold3DLike | null = meta.dim === 3 ? createFold3D(`3D fold of ${String(meta.sequence.length)} residues`) : null;
    let timer: ReturnType<typeof setInterval> | null = null;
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
      const where = `${fmtInt(s.frame.evals)} / ${fmtInt(meta.budget)} evaluations · frame ${String(i + 1)} of ${String(trace.frames.length)}`;
      status.textContent = where;
      scrub.value = String(i);
      scrub.setAttribute("aria-valuetext", where);
    };
    const setPlaying = (playing: boolean): void => {
      play.replaceChildren(icon(playing ? "pause" : "play"), playing ? "Pause" : "Play");
      play.setAttribute("aria-pressed", String(playing));
    };
    const stop = (): void => {
      if (timer !== null) clearInterval(timer);
      timer = null;
      setPlaying(false);
    };
    scrub.addEventListener("input", () => {
      stop();
      show(Number(scrub.value));
    });
    play.addEventListener("click", () => {
      if (timer !== null) {
        stop();
        return;
      }
      let i = Number(scrub.value) >= last ? 0 : Number(scrub.value);
      setPlaying(true);
      timer = setInterval(() => {
        show(i);
        i += 1;
        if (i > last) stop();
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
    show(last);
    return { stop, dispose: () => view3d?.dispose() };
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
    try {
      summary = parseSummary(await fetchJson("summary.json"));
    } catch {
      summary = null;
    }
    if (!summary) {
      dashboard.replaceChildren(alert("The results could not be loaded. Reload the page to try again."));
      return;
    }
    fillSequences();
    await refresh();
  })();

  return root;
}
