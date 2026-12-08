// The Live solver page (design handoff README; PFOLD-DOM-015). Wires the input card, the race
// and the export/share actions to a SolverPool. Every text comes from the pure modules
// (inputs.ts, race.ts, format.ts); every node is built with textContent (no innerHTML).

import { encodeShare, decodeShare } from "../share/url";
import { MAX_RAW_LENGTH, budgetFor, parseSequence } from "../solver/input";
import {
  ALGORITHM_ORDER,
  benchmarkFor,
  buildJobs,
  formatEnergy,
  overrideError,
  presetLabel,
  randomSeed,
  randomSequence,
  type Benchmark,
  type Defaults,
  type Dim,
  type EffortName,
  type Overrides,
  type Params,
} from "../solver/options";
import type { PoolEvent, QueuedJob } from "../worker/pool";
import type { Algorithm, ParamValue } from "../worker/protocol";
import { renderConvergence, convergenceModel } from "../views/convergence";
import { el, icon } from "../views/dom";
import { createFold2DView, fold2dLabel, type Fold2DView } from "../views/fold2d";
import { createFold3D, type Fold3DLike } from "../views/fold3d";
import { heatmapModel, renderHeatmap } from "../views/heatmap";
import { fmtInt, residueStats } from "./format";
import {
  budgetLine,
  dimsOf,
  effortLabels,
  optionsSummary,
  parseParamText,
  presentationLabel,
  presetValue,
  quickPicks,
  raceSummary,
  runHint,
  type InputState,
  type Lattice,
  type RuntimeStatus,
} from "./inputs";
import {
  SERIES_NAME,
  allStopped,
  applyEvent,
  comparisonRows,
  groupView,
  panelView,
  raceProgress,
  runningCount,
  startRace,
  type BadgeView,
  type PanelView,
  type RaceState,
} from "./race";

export interface PoolLike {
  warmup(): void;
  run(jobs: readonly QueuedJob[]): void;
  cancel(): void;
}

export interface PageDeps {
  defaults: Defaults;
  benchmarks: readonly Benchmark[];
  createPool: (emit: (event: PoolEvent) => void) => PoolLike;
  query?: string; // location.search, for share links
  pageUrl?: string; // base of share links
  now?: () => number;
  copyText?: (text: string) => Promise<void>;
  download?: (name: string, blob: Blob) => void;
  /** Other sections behind header tabs (#results, #about), built on first visit. */
  views?: { results: () => HTMLElement; about: () => HTMLElement };
}

const STAGES = ["Loading the Python runtime", "Loading numpy", "Loading the solver"];
const CHOICES = new Map<string, readonly string[]>([
  ["strategy", ["penalty", "repair"]],
  ["crossover", ["one_point", "two_point", "uniform"]],
  ["topology", ["global", "ring"]],
  ["deposit", ["iteration_best", "global_best", "both"]],
]);

/** Okabe-Ito series colours (tokens.css --pf-ga / --pf-aco / --pf-pso). */
function seriesColor(a: Algorithm): string {
  switch (a) {
    case "GA":
      return "#0072B2";
    case "ACO":
      return "#D55E00";
    case "PSO":
      return "#009E73";
    case "GWO":
      return "#6A3D9A";
  }
}

function seriesName(a: Algorithm): string {
  switch (a) {
    case "GA":
      return SERIES_NAME.GA;
    case "ACO":
      return SERIES_NAME.ACO;
    case "PSO":
      return SERIES_NAME.PSO;
    case "GWO":
      return SERIES_NAME.GWO;
  }
}

function defaultParamsOf(defaults: Defaults, a: Algorithm): Map<string, ParamValue> {
  switch (a) {
    case "GA":
      return new Map(Object.entries(defaults.algorithms.GA));
    case "ACO":
      return new Map(Object.entries(defaults.algorithms.ACO));
    case "PSO":
      return new Map(Object.entries(defaults.algorithms.PSO));
    case "GWO":
      return new Map(Object.entries(defaults.algorithms.GWO));
  }
}
const MAX_SEED = 2 ** 31 - 1;
const HONESTY = "A single run is one random sample. The paper's conclusions rest on 30 runs per algorithm.";
const HEAT_REDRAW_MS = 250;

const paramKey = (alg: Algorithm, key: string): string => `${alg}.${key}`;
const fmtParam = (v: ParamValue | undefined): string => (v === null || v === undefined ? "" : String(v));

function badgeNode(badge: BadgeView, small: boolean): HTMLElement {
  const iconName = { reached: "check-circle", better: "star", gap: "arrows-down-up", na: "minus-circle" }[badge.kind];
  const strong = badge.kind === "reached" || badge.kind === "better";
  return el("span", { class: `pf-badge${strong ? " pf-badge-strong" : ""}${small ? " pf-badge-small" : ""}` }, [icon(iconName), badge.text]);
}

// ------------------------------------------------------------------ panel DOM ----

class PanelDom {
  readonly root: HTMLElement;
  private readonly pill = el("span", { class: "pf-pill", role: "status" });
  private readonly energy = el("span", { class: "pf-energy-value" });
  private readonly contacts = el("span", { class: "pf-contacts-line" });
  private readonly badgeSlot = el("span", { class: "pf-badge-slot" });
  private readonly foldArea = el("div", { class: "pf-fold-area" });
  private readonly charts = el("div", { class: "pf-charts" });
  private readonly convSlot = el("div", { class: "pf-conv-slot" });
  private readonly heatSlot = el("div", { class: "pf-heat-slot" });
  private readonly bar = el("div", { class: "pf-bar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100 });
  private readonly barFill = el("span", { class: "pf-bar-fill" });
  private readonly progressLeft = el("span");
  private readonly progressRight = el("span");
  private readonly note = el("p", { class: "pf-panel-note" });
  private readonly metrics = el("details", { class: "pf-metrics" });
  private view3d: Fold3DLike | null = null;
  private view2d: Fold2DView | null = null;
  private lastFoldKey = "";
  private lastHeatAt = -Infinity;
  private lastStatus = "";

  constructor(readonly id: string, readonly algorithm: Algorithm, readonly dim: Dim, private readonly sequence: string, private readonly now: () => number) {
    this.bar.append(this.barFill);
    const title = el("div", { class: "pf-panel-head" }, [
      el("h3", { class: "pf-panel-title" }, [algorithm]),
      el("span", { class: "pf-panel-lattice" }, [dim === 2 ? "2D square" : "3D cubic"]),
      el("span", { class: "pf-spacer" }),
      this.pill,
    ]);
    const energyBlock = el("div", { class: "pf-energy" }, [
      el("div", {}, [el("div", { class: "pf-energy-label" }, ["Best energy"]), this.energy]),
      el("div", { class: "pf-energy-side" }, [this.contacts, this.badgeSlot]),
    ]);
    this.charts.append(
      el("div", { class: "pf-conv-block" }, [el("div", { class: "pf-caption" }, ["Best energy vs evaluations"]), this.convSlot]),
      el("div", { class: "pf-heat-block" }, [el("div", { class: "pf-caption pf-heat-caption" }), this.heatSlot]),
    );
    const progress = el("div", { class: "pf-progress" }, [
      this.bar,
      el("div", { class: "pf-progress-text" }, [this.progressLeft, " ", this.progressRight]),
      this.note,
    ]);
    this.root = el("article", { class: `pf-panel pf-${algorithm.toLowerCase()}`, id: `panel-${id}`, "aria-label": `${seriesName(algorithm)}, ${String(dim)}D` }, [
      el("div", { class: "pf-topbar" }),
      title,
      energyBlock,
      this.foldArea,
      this.charts,
      progress,
      this.metrics,
    ]);
  }

  update(v: PanelView): void {
    const statusChanged = v.status !== this.lastStatus;
    this.lastStatus = v.status;
    this.root.dataset.status = v.status;
    this.root.setAttribute("aria-label", `${seriesName(v.algorithm)}, ${v.latticeLabel} lattice, ${v.statusLabel}`);

    if (statusChanged) {
      const pillIcon = { running: null, finished: "check", nofold: "check", cancelled: "stop", error: "warning" }[v.status];
      this.pill.className = `pf-pill pf-pill-${v.status}`;
      this.pill.replaceChildren(...(pillIcon ? [icon(pillIcon)] : [el("span", { class: "pf-pulse", "aria-hidden": "true" })]), v.statusLabel);
    }
    this.energy.textContent = v.energyText;
    this.contacts.textContent = v.contactsText;
    this.badgeSlot.replaceChildren(
      ...(v.badge ? [badgeNode(v.badge, true)] : v.noRefText ? [el("span", { class: "pf-noref" }, [v.noRefText])] : []),
    );

    const foldKey = `${v.status}|${v.energyText}|${String(v.fold?.coords.length ?? 0)}`;
    if (foldKey !== this.lastFoldKey) {
      this.lastFoldKey = foldKey;
      this.renderFold(v);
    }

    this.charts.hidden = !v.showCharts;
    if (v.showCharts) {
      this.convSlot.replaceChildren(renderConvergence(convergenceModel(v.chart), seriesColor(v.algorithm)));
      const t = this.now();
      if (statusChanged || t - this.lastHeatAt >= HEAT_REDRAW_MS) {
        this.lastHeatAt = t;
        const caption = this.charts.querySelector(".pf-heat-caption");
        if (caption) caption.textContent = v.heatTitle;
        this.heatSlot.replaceChildren(
          v.matrix.length > 0 ? renderHeatmap(heatmapModel(v.matrix, v.dim), seriesColor(v.algorithm), v.heatTitle) : el("span"),
        );
      }
    }

    const pct = Math.round(v.progress.fraction * 100);
    this.bar.setAttribute("aria-valuenow", String(pct));
    this.bar.setAttribute("aria-label", v.progress.text);
    this.barFill.style.width = `${(v.progress.fraction * 100).toFixed(1)}%`;
    this.barFill.classList.toggle("pf-bar-done", v.progress.done);
    this.progressLeft.textContent = v.progress.text;
    this.progressRight.textContent = v.progress.elapsedText;
    this.note.textContent = v.stopNote ?? "";
    this.note.hidden = v.stopNote === null;

    this.metrics.hidden = !v.showMetrics;
    if (v.showMetrics && statusChanged) {
      const dl = el("dl", {}, v.metrics.flatMap((m) => [el("dt", {}, [m.k]), el("dd", {}, [m.v])]));
      this.metrics.replaceChildren(
        el("summary", {}, ["Metrics and move string"]),
        dl,
        el("div", { class: "pf-caption" }, ["Moves"]),
        el("p", { class: "pf-moves" }, [v.moves]),
      );
    }
  }

  private renderFold(v: PanelView): void {
    const children: Node[] = [];
    if (v.showError) {
      children.push(el("div", { class: "pf-error-body" }, [el("h3", {}, [icon("warning"), "This run stopped with an error"]), el("p", {}, [v.errorText])]));
    } else if (v.showNoFold) {
      children.push(el("div", { class: "pf-nofold" }, [el("h3", {}, [icon("prohibit"), "No valid fold found"]), el("p", {}, [v.noFoldText])]));
    } else if (v.fold) {
      const label = fold2dLabel(this.sequence.length, v.fold.contacts.length).replace("2D", `${String(v.dim)}D`);
      if (v.dim === 2) {
        this.view2d ??= createFold2DView();
        this.view2d.setFold(v.fold.coords, v.fold.contacts, this.sequence, label);
        children.push(this.view2d.element);
      } else {
        this.view3d ??= createFold3D(label);
        this.view3d.setLabel(label);
        this.view3d.setFold(v.fold.coords, v.fold.contacts, this.sequence);
        children.push(this.view3d.element);
      }
    }
    if (v.showCancelledTag) children.push(el("span", { class: "pf-cancel-tag" }, [icon("stop"), "Cancelled · best fold so far"]));
    this.foldArea.classList.toggle("pf-fold-error", v.showError);
    this.foldArea.replaceChildren(...children);
  }

  /** A drawable image of the fold for export (2D: SVG element, 3D: PNG data URL). */
  exportImage(): SVGSVGElement | string | null {
    if (this.dim === 3) return this.view3d?.snapshot() ?? null;
    this.view2d?.settle(); // never export a half-moved fold
    return this.foldArea.querySelector<SVGSVGElement>("svg.pf-fold2d");
  }

  dispose(): void {
    this.view3d?.dispose();
    this.view3d = null;
    this.view2d?.dispose();
    this.view2d = null;
  }
}

// ------------------------------------------------------------------ the page ----

export function mountPage(root: HTMLElement, deps: PageDeps): { destroy(): void } {
  const { defaults, benchmarks } = deps;
  const now = deps.now ?? (() => performance.now());
  const copyText = deps.copyText ?? ((t: string) => navigator.clipboard.writeText(t));
  const download =
    deps.download ??
    ((name: string, blob: Blob) => {
      const url = URL.createObjectURL(blob);
      const a = el("a", { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    });

  // ---- state ----
  const state: InputState = {
    sequenceText: "",
    lattice: "Both",
    algorithms: ALGORITHM_ORDER.filter((a) => !defaults.liveOnly.includes(a)), // live-only ones are opt-in
    effort: "Standard",
    seed: 12345,
    stopAtBestKnown: true,
    overrides: {},
  };
  const shared = decodeShare(deps.query ?? "");
  if (shared.ok) {
    const s = shared.state;
    state.sequenceText = s.sequence;
    state.lattice = s.dims.length === 2 ? "Both" : s.dims[0] === 3 ? "3D" : "2D";
    state.algorithms = [...s.algorithms];
    state.effort = s.effort;
    state.seed = s.seed;
  }
  const defaultMaps = new Map(ALGORITHM_ORDER.map((a) => [a, defaultParamsOf(defaults, a)]));
  const defaultParams = (a: Algorithm): Map<string, ParamValue> => defaultMaps.get(a) ?? new Map<string, ParamValue>();
  const overrideMaps = new Map<Algorithm, Map<string, ParamValue>>();
  const paramText = new Map<string, string>();
  const paramErrors = new Map<string, string>();
  for (const alg of ALGORITHM_ORDER) {
    for (const [key, value] of defaultParams(alg)) paramText.set(paramKey(alg, key), fmtParam(value));
  }
  let runtime: RuntimeStatus = "loading";
  let stage = STAGES[0] ?? "";
  let presentation = false;
  let editInputs = false;
  let randomLength = 24;
  let race: RaceState | null = null;
  let panels = new Map<string, PanelDom>();
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  // ---- static shell ----
  const switchBtn = el("button", { type: "button", class: "pf-switch", role: "switch", "aria-checked": "false", "aria-label": "Presentation mode" }, [
    el("span", { class: "pf-switch-knob" }),
  ]);
  const tabs = deps.views
    ? el("nav", { class: "pf-tabs", "aria-label": "Sections" }, [
        el("a", { href: "#", "data-tab": "live" }, ["Live solver"]),
        el("a", { href: "#results", "data-tab": "results" }, ["Paper results"]),
        el("a", { href: "#about", "data-tab": "about" }, ["About"]),
      ])
    : null;
  const header = el("header", { class: "pf-header" }, [
    el("div", { class: "pf-header-inner" }, [
      el("div", { class: "pf-brand" }, [el("span", { class: "pf-logo" }, ["ProteinFold"]), el("span", { class: "pf-tagline" }, ["HP lattice folding by search · EECS 6180, University of Toledo"])]),
      tabs,
      el("span", { class: "pf-spacer" }),
      el("label", { class: "pf-switch-row" }, [switchBtn, "Presentation mode"]),
    ]),
  ]);
  const cardSlot = el("section", { class: "pf-card-slot", "aria-label": "Inputs" });
  const raceSlot = el("section", { class: "pf-race-slot", "aria-label": "The race" });
  const footnote = el("p", { class: "pf-footnote" });
  const toastSlot = el("div", { class: "pf-toast-slot" });
  const content = el("main", { class: "pf-content" }, [
    el("div", { class: "pf-intro" }, [
      el("h1", {}, ["Live solver"]),
      el("p", { class: "pf-lead" }, [
        "Type an HP sequence, choose the algorithms and watch them search for a low-energy fold. Every run is a fresh search in your browser: nothing is trained in advance and nothing is stored.",
      ]),
    ]),
    cardSlot,
    raceSlot,
    footnote,
  ]);
  const otherView = el("main", { class: "pf-content pf-other", hidden: true });
  root.replaceChildren(header, content, otherView, toastSlot);
  const built = new Map<string, HTMLElement>();
  function route(): void {
    const views = deps.views;
    if (!views) return;
    const tab = location.hash === "#results" ? "results" : location.hash === "#about" ? "about" : "live";
    for (const a of root.querySelectorAll<HTMLAnchorElement>(".pf-tabs a")) {
      if (a.dataset.tab === tab) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    content.hidden = tab !== "live";
    otherView.hidden = tab === "live";
    document.title = `ProteinFold · ${tab === "results" ? "Paper results" : tab === "about" ? "About" : "Live solver"}`;
    if (tab === "live") return;
    let node = built.get(tab);
    if (!node) {
      node = tab === "results" ? views.results() : views.about();
      built.set(tab, node);
    }
    otherView.replaceChildren(node);
  }
  if (deps.views) {
    window.addEventListener("hashchange", route);
    route();
  }

  // ---- input card ----
  const textarea = el("textarea", {
    id: "pf-sequence",
    class: "pf-seq-input",
    rows: 2,
    spellcheck: "false",
    maxlength: MAX_RAW_LENGTH, // parseSequence rejects longer text anyway; this stops huge pastes early
    placeholder: "e.g. HPHPPHHPHPPHPHHPPHPH",
    "aria-describedby": "pf-seq-help",
  });
  textarea.value = state.sequenceText;
  const seqStats = el("span", { class: "pf-seq-stats" });
  const seqHelp = el("div", { id: "pf-seq-help", class: "pf-seq-help" });
  const residues = el("div", { class: "pf-residues", "aria-hidden": "true" });
  const preset = el("select", { id: "pf-preset", class: "pf-select" }, [
    el("option", { value: "" }, ["Choose a benchmark…"]),
    ...([2, 3] as const).map((dim) =>
      el("optgroup", { label: dim === 2 ? "2D square lattice" : "3D cubic lattice" },
        benchmarks.filter((b) => b.dim === dim).map((b) => el("option", { value: b.id }, [presetLabel(b)]))),
    ),
  ]);
  const lengthInput = el("input", { id: "pf-length", type: "number", min: 3, max: 100, value: randomLength, class: "pf-input pf-length" });
  const randomBtn = el("button", { type: "button", class: "pf-btn" }, [icon("shuffle"), "Random"]);
  const latticeSeg = el("div", { class: "pf-seg pf-seg-lattice", role: "group", "aria-label": "Lattice" },
    (["2D", "3D", "Both"] as Lattice[]).map((l) => el("button", { type: "button", "data-value": l }, [l])));
  const algButtons = ALGORITHM_ORDER.map((a) =>
    el("button", { type: "button", class: `pf-alg pf-${a.toLowerCase()}`, "data-alg": a, title: defaults.liveOnly.includes(a) ? `${seriesName(a)}: live solver only, not tuned, not part of the paper` : seriesName(a) }, [
      el("i", { "aria-hidden": "true" }),
      a,
      defaults.liveOnly.includes(a) ? el("span", { class: "pf-alg-tag" }, ["live only"]) : null, // visible, not only a tooltip
    ]),
  );
  const effortSeg = el("div", { class: "pf-seg pf-seg-effort", role: "group", "aria-label": "Effort" },
    defaults.effort.map((e) => el("button", { type: "button", "data-value": e.name }, [el("span", { class: "pf-seg-name" }, [e.name]), el("span", { class: "pf-seg-est" })])));
  const budget = el("p", { class: "pf-help pf-budget" });
  const stopBox = el("input", { type: "checkbox", id: "pf-stop" });
  stopBox.checked = state.stopAtBestKnown;
  const seedInput = el("input", { id: "pf-seed", type: "number", min: 0, max: MAX_SEED, class: "pf-input pf-seed", value: state.seed });
  const diceBtn = el("button", { type: "button", class: "pf-btn pf-icon-btn", "aria-label": "New random seed" }, [icon("dice-five")]);
  const resetParams = el("button", { type: "button", class: "pf-btn pf-reset-params" }, [icon("arrow-counter-clockwise"), "Reset to tuned values"]);
  // name the configuration(s) the shipped defaults were exported from (decision D56: main_2d + gwo_2d)
  const several = defaults.source_config.includes("+");
  const paramNote = el("p", { class: "pf-param-note" }, [
    `Defaults from ${defaults.source_config}, the configuration${several ? "s" : ""} used for the paper. `]);
  const paramFields = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const paramErrorNodes = new Map<string, HTMLElement>();
  const paramGrid = el("div", { class: "pf-param-grid" }, ALGORITHM_ORDER.map((alg) =>
    el("div", { class: "pf-param-col" }, [
      el("div", { class: "pf-param-head" }, [el("span", { class: `pf-swatch pf-${alg.toLowerCase()}` }), alg]),
      defaults.liveOnly.includes(alg)
        ? el("p", { class: "pf-param-note pf-live-only" }, [`${seriesName(alg)}: live solver only. Standard settings, not tuned, not part of the paper. Slow on long chains: its early exploration makes many folds that must be repaired.`])
        : null,
      ...[...defaultParams(alg)].map(([key, value]) => {
        const id = `pf-param-${alg}-${key}`;
        const choices = CHOICES.get(key);
        const field: HTMLInputElement | HTMLSelectElement = choices && typeof value === "string"
          ? el("select", { id, class: "pf-select pf-param-field" }, choices.map((c) => el("option", { value: c }, [c])))
          : el("input", { id, type: "text", class: "pf-input pf-param-field", inputmode: "decimal", placeholder: value === null ? "auto" : null });
        field.value = paramText.get(paramKey(alg, key)) ?? "";
        field.dataset.alg = alg;
        field.dataset.key = key;
        paramFields.set(paramKey(alg, key), field);
        const err = el("p", { class: "pf-field-error", role: "alert", hidden: true });
        paramErrorNodes.set(paramKey(alg, key), err);
        return el("div", { class: "pf-param-row" }, [el("label", { for: id }, [key]), field, err]);
      }),
    ]),
  ));
  const advanced = el("details", { class: "pf-advanced" }, [
    el("summary", {}, [el("span", { class: "pf-adv-title" }, ["Advanced parameters"]), el("span", { class: "pf-adv-sub" }, [" · tuned values from the paper"])]),
    paramNote,
    paramGrid,
  ]);
  const loadingSlot = el("div", { class: "pf-strip-slot" });
  const runBtn = el("button", { type: "button", class: "pf-run" }, [icon("play"), "Run"]);
  const cancelBtn = el("button", { type: "button", class: "pf-run pf-cancel" }, [icon("stop"), "Cancel"]);
  const hint = el("span", { class: "pf-run-hint" });
  const shareBtn = el("button", { type: "button", class: "pf-btn pf-share" }, [icon("link"), "Share link"]);
  const exportBtn = el("button", { type: "button", class: "pf-btn pf-export", "aria-haspopup": "menu", "aria-expanded": "false" }, [icon("download-simple"), "Export", icon("caret-down")]);
  const exportMenu = el("div", { class: "pf-menu", role: "menu", hidden: true }, [
    el("button", { type: "button", role: "menuitem", "data-format": "png" }, [icon("image"), "Folds as PNG"]),
    el("button", { type: "button", role: "menuitem", "data-format": "svg" }, [icon("file-svg"), "Folds as SVG"]),
    el("button", { type: "button", role: "menuitem", "data-format": "json" }, [icon("brackets-curly"), "Results as JSON"]),
  ]);
  const runSlot = el("span", { class: "pf-run-slot" });

  const card = el("div", { class: "pf-card" }, [
    el("div", { class: "pf-card-cols" }, [
      el("div", { class: "pf-col pf-col-seq" }, [
        el("div", { class: "pf-seq-head" }, [el("label", { for: "pf-sequence", class: "pf-seq-label" }, ["Sequence"]), seqStats]),
        textarea,
        seqHelp,
        residues,
        el("div", { class: "pf-preset-row" }, [
          el("div", { class: "pf-field pf-grow" }, [el("label", { for: "pf-preset" }, ["Benchmark preset"]), preset]),
          el("div", { class: "pf-field" }, [el("label", { for: "pf-length" }, ["Length"]), lengthInput]),
          randomBtn,
        ]),
      ]),
      el("div", { class: "pf-col pf-col-opts" }, [
        el("div", { class: "pf-field" }, [el("span", { class: "pf-label" }, ["Lattice"]), latticeSeg]),
        el("div", { class: "pf-field" }, [el("span", { class: "pf-label" }, ["Algorithms"]), el("div", { class: "pf-alg-row" }, algButtons)]),
        el("div", { class: "pf-field" }, [el("span", { class: "pf-label" }, ["Effort"]), effortSeg, budget]),
        el("label", { class: "pf-check" }, [stopBox, el("span", {}, [el("span", { class: "pf-check-title" }, ["Stop at the best known energy"]), el("span", { class: "pf-help" }, ["Benchmark sequences only. A run ends early once it reaches the published value."])])]),
        el("div", { class: "pf-field" }, [el("label", { for: "pf-seed", class: "pf-label" }, ["Seed"]), el("div", { class: "pf-seed-row" }, [seedInput, diceBtn, el("span", { class: "pf-help" }, ["Same seed, same run."])])]),
        advanced,
      ]),
    ]),
    loadingSlot,
    el("div", { class: "pf-actions" }, [runSlot, hint, el("span", { class: "pf-spacer" }), shareBtn, el("div", { class: "pf-export-wrap" }, [exportBtn, exportMenu])]),
  ]);

  // presentation summary bar
  const summaryLabel = el("span", { class: "pf-summary-label" });
  const summarySeq = el("span", { class: "pf-summary-seq" });
  const summaryOpts = el("span", { class: "pf-summary-options" });
  const editBtn = el("button", { type: "button", class: "pf-btn pf-edit-inputs" }, [icon("sliders-horizontal"), "Edit inputs"]);
  const summaryRun = el("span", { class: "pf-run-slot" });
  const summary = el("div", { class: "pf-card pf-summary" }, [
    el("div", { class: "pf-summary-text" }, [summaryLabel, summarySeq]),
    summaryOpts,
    el("span", { class: "pf-spacer" }),
    editBtn,
    summaryRun,
  ]);

  // ---- derived ----
  const parsed = () => parseSequence(state.sequenceText);
  const firstParamError = (): string | null => {
    for (const alg of ALGORITHM_ORDER) {
      if (!state.algorithms.includes(alg)) continue;
      for (const key of defaultParams(alg).keys()) {
        const e = paramErrors.get(paramKey(alg, key));
        if (e) return e;
      }
    }
    return null;
  };
  const running = () => (race ? runningCount(race) : 0);

  // ---- refreshers ----
  function refreshCard(): void {
    const p = parsed();
    const empty = state.sequenceText.trim() === "";
    seqStats.textContent = residueStats(state.sequenceText);
    textarea.setAttribute("aria-invalid", String(!p.ok && !empty));
    textarea.classList.toggle("pf-invalid", !p.ok && !empty);
    if (!p.ok && !empty) {
      seqHelp.replaceChildren(el("span", { class: "pf-seq-error", role: "alert" }, [icon("warning-circle"), p.error]));
    } else {
      seqHelp.replaceChildren(el("span", {}, ["H and P only, 3 to 100 residues. Case and spaces are ignored."]));
    }
    residues.replaceChildren(
      ...(p.ok ? Array.from({ length: p.sequence.length }, (_, i) => el("span", { class: `pf-residue pf-residue-${p.sequence.charAt(i) === "H" ? "h" : "p"}` })) : []),
    );
    preset.value = presetValue(state.sequenceText, benchmarks);
    for (const b of latticeSeg.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.value === state.lattice));
    for (const b of algButtons) {
      const on = state.algorithms.includes(b.dataset.alg as Algorithm);
      b.setAttribute("aria-pressed", String(on));
      const box = b.querySelector("i");
      if (box) box.className = on ? "ph-fill ph-check-square" : "ph ph-square";
    }
    const labels = effortLabels(state, defaults);
    effortSeg.querySelectorAll("button").forEach((b, i) => {
      b.setAttribute("aria-pressed", String(b.dataset.value === state.effort));
      const est = b.querySelector(".pf-seg-est");
      if (est) est.textContent = labels.at(i) ?? "";
    });
    budget.textContent = budgetLine(state, defaults);
    const changed = [...paramFields.entries()].some(([k, f]) => {
      const [alg = "", key = ""] = k.split(".");
      return f.value.trim() !== fmtParam(defaultParams(alg as Algorithm).get(key));
    });
    if (changed) paramNote.append(resetParams);
    else resetParams.remove();
    for (const [k, node] of paramErrorNodes) {
      const msg = paramErrors.get(k) ?? null;
      node.textContent = msg ?? "";
      node.hidden = msg === null;
      const field = paramFields.get(k);
      field?.setAttribute("aria-invalid", String(msg !== null));
      field?.classList.toggle("pf-invalid", msg !== null);
    }
    refreshActions();
    refreshLoading();
  }

  function refreshActions(): void {
    const h = runHint({ state, defaults, benchmarks, runtime, running: running(), total: race?.panels.length ?? 0, paramError: firstParamError() });
    hint.textContent = h.text;
    hint.classList.toggle("pf-error", h.error);
    runBtn.disabled = !h.canRun;
    const isRunning = running() > 0;
    const button = isRunning ? cancelBtn : runBtn;
    for (const slot of [runSlot, summaryRun]) slot.replaceChildren();
    (presentation && !editInputs ? summaryRun : runSlot).append(button);
    shareBtn.disabled = !parsed().ok;
    exportBtn.disabled = !race || !allStopped(race);
    if (exportBtn.disabled) closeMenu();
    summaryLabel.textContent = presentationLabel(parsed().ok ? (parsed() as { sequence: string }).sequence : state.sequenceText.trim(), benchmarks);
    summarySeq.textContent = state.sequenceText.replace(/\s+/g, "").toUpperCase();
    summaryOpts.textContent = optionsSummary(state);
  }

  function refreshLoading(): void {
    if (runtime === "ready") {
      loadingSlot.replaceChildren();
      return;
    }
    if (runtime === "failed") {
      const retry = el("button", { type: "button", class: "pf-btn pf-retry" }, [icon("arrow-clockwise"), "Try again"]);
      retry.addEventListener("click", () => {
        runtime = "loading";
        stage = STAGES[0] ?? "";
        refreshCard();
        pool.warmup();
      });
      loadingSlot.replaceChildren(
        el("div", { class: "pf-failed", role: "alert" }, [
          icon("plugs"),
          el("div", {}, [
            el("h2", {}, ["The solver could not be loaded"]),
            el("p", {}, ["The Python runtime did not finish downloading. Check the connection and try again. After one successful visit the site also works offline."]),
          ]),
          retry,
        ]),
      );
      return;
    }
    const current = Math.max(0, STAGES.indexOf(stage));
    const fill = el("span", { class: "pf-bar-fill pf-bar-ink" });
    fill.style.width = `${(((current + 0.5) / STAGES.length) * 100).toFixed(0)}%`;
    loadingSlot.replaceChildren(
      el("div", { class: "pf-loading", role: "status", "aria-live": "polite" }, [
        el("div", { class: "pf-loading-head" }, [
          el("span", { class: "pf-loading-title" }, [stage]),
          el("span", { class: "pf-help" }, ["About 15 MB, first visit only. Cached for offline use afterwards."]),
        ]),
        el("div", { class: "pf-bar" }, [fill]),
        el("ul", { class: "pf-stages" }, STAGES.map((s, i) => {
          const kind = i < current ? "done" : i === current ? "current" : "pending";
          const ic = kind === "done" ? "check-circle" : kind === "current" ? "circle-dashed" : "circle";
          return el("li", { class: `pf-stage pf-stage-${kind}` }, [icon(ic), s]);
        })),
      ]),
    );
  }

  function refreshMode(): void {
    switchBtn.setAttribute("aria-checked", String(presentation));
    document.documentElement.classList.toggle("pf-presenting", presentation);
    cardSlot.replaceChildren(presentation && !editInputs ? summary : card);
    refreshActions();
  }

  // ---- race area ----
  function groupNode(dim: Dim, children: Node[]): HTMLElement {
    return el("section", { class: `pf-group pf-group-${String(dim)}` }, children);
  }

  function groupHeader(title: string, subtitle: string, badge: BadgeView | null, note: string): HTMLElement {
    return el("div", { class: "pf-group-head" }, [
      el("h3", { class: "pf-group-title" }, [title]),
      el("span", { class: "pf-group-progress" }, [subtitle]),
      el("span", { class: "pf-spacer" }),
      badge ? badgeNode(badge, false) : null,
      el("span", { class: "pf-ref-note" }, [note]),
    ]);
  }

  function legend(): HTMLElement {
    return el("div", { class: "pf-legend", "aria-hidden": "true" }, [
      el("span", {}, [el("span", { class: "pf-dot pf-dot-h" }), "H hydrophobic"]),
      el("span", {}, [el("span", { class: "pf-dot pf-dot-p" }), "P polar"]),
      el("span", {}, [el("span", { class: "pf-dash" }), "H–H contact (−1 each)"]),
      el("span", {}, [el("span", { class: "pf-dot pf-dot-start" }), "Start (bead 0)"]),
    ]);
  }

  function renderIdle(): void {
    footnote.textContent = "";
    const p = parsed();
    if (!p.ok) {
      const picks = quickPicks(benchmarks).map((q) => {
        const b = el("button", { type: "button", class: "pf-btn pf-quick", "data-id": q.id }, [el("strong", {}, [q.id]), el("span", { class: "pf-help" }, [q.detail])]);
        b.addEventListener("click", () => {
          pickBenchmark(q.id);
        });
        return b;
      });
      raceSlot.replaceChildren(
        el("div", { class: "pf-empty" }, [
          el("h2", {}, ["Nothing to race yet"]),
          el("p", {}, ["Enter a sequence above, or start from a published benchmark. Each selected algorithm then gets its own panel on each lattice."]),
          el("div", { class: "pf-quick-row" }, picks),
        ]),
      );
      return;
    }
    const preset0 = defaults.effort.find((e) => e.name === state.effort);
    const n = p.sequence.length;
    const budgetN = preset0 ? budgetFor(n, preset0) : 0;
    const algs = ALGORITHM_ORDER.filter((a) => state.algorithms.includes(a));
    const groups = dimsOf(state.lattice).map((dim) => {
      const bench = benchmarkFor(p.sequence, dim, benchmarks);
      const note = bench ? `${bench.id} · best known ${formatEnergy(bench.best_known_energy)}` : "";
      return groupNode(dim, [
        groupHeader(dim === 2 ? "2D square lattice" : "3D cubic lattice", `${String(algs.length)} runs`, null, note),
        el("div", { class: "pf-panel-grid" }, algs.map((a) => {
          const est = effortLabels({ ...state, algorithms: [a] }, defaults)[defaults.effort.findIndex((e) => e.name === state.effort)] ?? "";
          return el("div", { class: `pf-waiting pf-${a.toLowerCase()}` }, [
            el("div", { class: "pf-waiting-head" }, [el("span", { class: `pf-swatch pf-${a.toLowerCase()}` }), el("span", { class: "pf-waiting-alg" }, [a]), el("span", {}, [dim === 2 ? "2D square" : "3D cubic"])]),
            el("p", {}, [`${fmtInt(budgetN)} evaluations · ${est}`]),
            el("p", { class: "pf-help pf-waiting-foot" }, ["Waiting for Run"]),
          ]);
        })),
      ]);
    });
    raceSlot.replaceChildren(
      el("div", { class: "pf-race-head" }, [el("h2", {}, ["The race"]), el("p", { class: "pf-race-summary" }, [raceSummary(p.sequence, state.effort, budgetN, benchmarks)])]),
      ...groups,
    );
  }

  function buildRace(r: RaceState): void {
    for (const p of panels.values()) p.dispose();
    panels = new Map(r.panels.map((p) => [p.id, new PanelDom(p.id, p.algorithm, p.dim, r.meta.sequence, now)]));
    renderRaceShell(r);
  }

  const raceProgressNode = el("p", { class: "pf-race-progress", "aria-live": "polite" });
  const groupHeads = new Map<Dim, HTMLElement>();
  const compareSlots = new Map<Dim, HTMLElement>();

  function renderRaceShell(r: RaceState): void {
    groupHeads.clear();
    compareSlots.clear();
    const groups = r.meta.dims.map((dim) => {
      const head = el("div");
      groupHeads.set(dim, head);
      const compare = el("div", { class: "pf-compare-slot" });
      compareSlots.set(dim, compare);
      return groupNode(dim, [head, el("div", { class: "pf-panel-grid" }, r.panels.filter((p) => p.dim === dim).map((p) => panels.get(p.id)?.root ?? el("div"))), compare]);
    });
    raceSlot.replaceChildren(
      el("div", { class: "pf-race-head" }, [
        el("div", {}, [
          el("h2", {}, ["The race"]),
          el("p", { class: "pf-race-summary" }, [`${raceSummary(r.meta.sequence, r.meta.effort, r.meta.budget, benchmarks)} · seed ${String(r.meta.seed)}`]),
          raceProgressNode,
        ]),
        el("span", { class: "pf-spacer" }),
        legend(),
      ]),
      el("p", { class: "pf-honesty", role: "note" }, [icon("info"), HONESTY]),
      ...groups,
    );
  }

  function refreshRace(ids?: readonly string[]): void {
    if (!race) return;
    const r = race;
    const t = now();
    for (const p of r.panels) {
      if (ids && !ids.includes(p.id)) continue;
      panels.get(p.id)?.update(panelView(r, p.id, t));
    }
    raceProgressNode.textContent = raceProgress(r);
    const done = allStopped(r);
    for (const dim of r.meta.dims) {
      const g = groupView(r, dim);
      groupHeads.get(dim)?.replaceChildren(groupHeader(g.title, g.progressText, g.badge, g.refNote));
      const slot = compareSlots.get(dim);
      if (slot) slot.replaceChildren(...(done ? [comparisonTable(r, dim)] : []));
    }
    footnote.textContent = done
      ? `Energies are comparable only within one lattice. Seed ${String(r.meta.seed)} for every run; the same seed reproduces the same search.`
      : "";
    refreshActions();
  }

  function comparisonTable(r: RaceState, dim: Dim): HTMLElement {
    const rows = comparisonRows(r, dim, now());
    const head = ["Algorithm", "Energy E", "H–H contacts", "Valid", "Evals used", "Evals to best", "Runtime", "Status", "Moves"];
    return el("div", { class: "pf-compare" }, [
      el("p", { class: "pf-compare-caption" }, [`${String(dim)}D comparison`]),
      el("div", { class: "pf-table-wrap" }, [
        el("table", {}, [
          el("thead", {}, [el("tr", {}, head.map((h) => el("th", { scope: "col" }, [h])))]),
          el("tbody", {}, rows.map((row) =>
            el("tr", { class: row.isBest ? "pf-best" : null }, [
              el("th", { scope: "row" }, [el("span", { class: `pf-swatch pf-${row.algorithm.toLowerCase()}` }), row.algorithm]),
              el("td", { class: "pf-num pf-table-energy" }, [row.isBest ? el("span", { class: "pf-best-pill" }, ["Best"]) : null, row.energyText]),
              el("td", { class: "pf-num" }, [row.contacts]),
              el("td", {}, [row.valid]),
              el("td", { class: "pf-num" }, [row.evalsUsed]),
              el("td", { class: "pf-num" }, [row.evalsToBest]),
              el("td", { class: "pf-num" }, [row.runtime]),
              el("td", {}, [row.statusLabel]),
              el("td", { class: "pf-moves" }, [row.moves]),
            ]),
          )),
        ]),
      ]),
    ]);
  }

  function refreshAll(): void {
    refreshCard();
    if (!race) renderIdle();
  }

  // ---- pool ----
  const pool = deps.createPool((event) => {
    if (event.kind === "loading") {
      if (runtime !== "ready") {
        stage = event.stage;
        refreshLoading();
      }
      return;
    }
    if (event.kind === "ready") {
      runtime = "ready";
      refreshCard();
      return;
    }
    if (event.kind === "unavailable") {
      runtime = "failed";
      refreshCard();
      return;
    }
    if (!race) return;
    race = applyEvent(race, event, now());
    refreshRace([event.id]);
  });

  // ---- actions ----
  function setSequence(text: string): void {
    state.sequenceText = text;
    textarea.value = text;
  }

  function onParamInput(field: HTMLInputElement | HTMLSelectElement): void {
    const alg = field.dataset.alg as Algorithm;
    const key = field.dataset.key ?? "";
    const k = paramKey(alg, key);
    const base = defaultParams(alg).get(key);
    const parsedValue = parseParamText(field.value, base);
    const changes = overrideMaps.get(alg) ?? new Map<string, ParamValue>();
    changes.delete(key);
    if (!parsedValue.ok) {
      paramErrors.set(k, `Parameter ${key} for ${alg} has the wrong type.`);
    } else {
      const err = overrideError(alg, key, parsedValue.value, defaults);
      if (err) paramErrors.set(k, err);
      else paramErrors.delete(k);
      if (!err && parsedValue.value !== base) changes.set(key, parsedValue.value);
    }
    overrideMaps.set(alg, changes);
    state.overrides = currentOverrides();
    refreshCard();
  }

  function currentOverrides(): Overrides {
    const of = (a: Algorithm): Params => Object.fromEntries(overrideMaps.get(a) ?? []);
    return { GA: of("GA"), ACO: of("ACO"), PSO: of("PSO"), GWO: of("GWO") };
  }

  function validOverrides(): Overrides {
    return state.overrides;
  }

  function onRun(): void {
    const h = runHint({ state, defaults, benchmarks, runtime, running: running(), total: 0, paramError: firstParamError() });
    if (!h.canRun) return;
    const p = parsed();
    if (!p.ok) return;
    const built = buildJobs(
      {
        sequence: state.sequenceText,
        dims: dimsOf(state.lattice),
        algorithms: state.algorithms,
        effort: state.effort,
        seed: state.seed,
        stopAtBestKnown: state.stopAtBestKnown,
      },
      defaults,
      benchmarks,
      validOverrides(),
    );
    if (!built.ok) {
      hint.textContent = built.error;
      hint.classList.add("pf-error");
      return;
    }
    const preset0 = defaults.effort.find((e) => e.name === state.effort);
    race = startRace(
      {
        sequence: p.sequence,
        n: p.sequence.length,
        effort: state.effort,
        budget: preset0 ? budgetFor(p.sequence.length, preset0) : 0,
        seed: state.seed,
        dims: dimsOf(state.lattice),
        algorithms: ALGORITHM_ORDER.filter((a) => state.algorithms.includes(a)),
        benchmarks,
      },
      built.jobs,
      now(),
    );
    buildRace(race);
    if (presentation) editInputs = false;
    refreshMode();
    refreshRace();
    pool.run(built.jobs);
  }

  function showToast(message: string): void {
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastSlot.replaceChildren(el("div", { class: "pf-toast", role: "status" }, [icon("check"), message]));
    toastTimer = setTimeout(() => {
      toastSlot.replaceChildren();
    }, 2600);
  }

  function closeMenu(): void {
    exportMenu.hidden = true;
    exportBtn.setAttribute("aria-expanded", "false");
  }

  function resultsJson(): Blob {
    const r = race;
    const data = r
      ? {
          sequence: r.meta.sequence,
          seed: r.meta.seed,
          effort: r.meta.effort,
          budget: r.meta.budget,
          runs: r.panels.map((p) => ({ id: p.id, algorithm: p.algorithm, lattice: p.dim, status: p.status, result: p.result, error: p.errorText })),
        }
      : {};
    return new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  }

  function foldsSvg(): Blob {
    const parts = [...panels.values()].filter((p) => p.dim === 2).map((p) => ({ title: `${p.algorithm} · 2D`, svg: p.exportImage() }));
    const doc = document.implementation.createDocument("http://www.w3.org/2000/svg", "svg", null);
    const outer = doc.documentElement;
    outer.setAttribute("viewBox", `0 0 ${String(Math.max(1, parts.length) * 320)} 340`);
    parts.forEach((part, i) => {
      const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("transform", `translate(${String(i * 320)},0)`);
      const title = doc.createElementNS("http://www.w3.org/2000/svg", "text");
      title.setAttribute("x", "10");
      title.setAttribute("y", "24");
      title.textContent = part.title;
      g.append(title);
      if (part.svg instanceof SVGSVGElement) {
        const copy = part.svg.cloneNode(true) as SVGSVGElement;
        copy.setAttribute("x", "10");
        copy.setAttribute("y", "34");
        copy.setAttribute("width", "300");
        copy.setAttribute("height", "300");
        g.append(doc.importNode(copy, true));
      }
      outer.append(g);
    });
    const style = doc.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent =
      ".pf-grid line{stroke:#E6E2DA;stroke-width:1}.pf-contacts line{stroke:#B5306A;stroke-width:2;stroke-dasharray:5 4}.pf-chain{fill:none;stroke:#3A4048;stroke-width:3;stroke-linejoin:round;stroke-linecap:round}.pf-start circle{fill:none;stroke:#1A1D21;stroke-width:2}.pf-start text{font-family:sans-serif;font-weight:500;fill:#1A1D21}.pf-bead-h{fill:#B5306A;stroke:#6E1840;stroke-width:1.75}.pf-bead-p{fill:#fff;stroke:#7D838C;stroke-width:1.75}text{font-family:sans-serif;font-size:16px}";
    outer.prepend(style);
    return new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" });
  }

  async function foldsPng(): Promise<Blob | null> {
    const tiles = [...panels.values()].map((p) => ({ title: `${p.algorithm} · ${String(p.dim)}D`, image: p.exportImage() }));
    const W = 360;
    const H = 380;
    const canvas = el("canvas", { width: tiles.length * W, height: H });
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, tile] of tiles.entries()) {
      ctx.fillStyle = "#1A1D21";
      ctx.font = "600 18px sans-serif";
      ctx.fillText(tile.title, i * W + 12, 28);
      let src: string | null = null;
      let revoke = false;
      if (typeof tile.image === "string") src = tile.image;
      else if (tile.image) {
        const single = new Blob([new XMLSerializer().serializeToString(tile.image)], { type: "image/svg+xml" });
        src = URL.createObjectURL(single);
        revoke = true;
      }
      if (!src) continue;
      const img = new Image();
      img.src = src;
      try {
        await img.decode();
        ctx.drawImage(img, i * W + 10, 40, W - 20, H - 50);
      } catch {
        // an image that cannot be drawn is left out of the export
      }
      if (revoke) URL.revokeObjectURL(src);
    }
    return new Promise((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
  }

  // ---- events ----
  textarea.addEventListener("input", () => {
    state.sequenceText = textarea.value;
    refreshAll();
  });
  /** Load a benchmark; a single-lattice choice follows the benchmark's lattice. */
  function pickBenchmark(id: string): void {
    const b = benchmarks.find((x) => x.id === id);
    if (!b) return;
    setSequence(b.sequence);
    if (state.lattice !== "Both") state.lattice = b.dim === 2 ? "2D" : "3D";
    refreshAll();
  }
  preset.addEventListener("change", () => {
    pickBenchmark(preset.value);
  });
  lengthInput.addEventListener("change", () => {
    const v = Math.round(Number(lengthInput.value));
    randomLength = Number.isFinite(v) ? Math.min(100, Math.max(3, v)) : 24;
    lengthInput.value = String(randomLength);
  });
  randomBtn.addEventListener("click", () => {
    setSequence(randomSequence(randomLength, Math.random));
    refreshAll();
  });
  latticeSeg.addEventListener("click", (ev) => {
    const b = (ev.target as Element).closest("button");
    if (!b?.dataset.value) return;
    state.lattice = b.dataset.value as Lattice;
    refreshAll();
  });
  for (const b of algButtons) {
    b.addEventListener("click", () => {
      const a = b.dataset.alg as Algorithm;
      state.algorithms = state.algorithms.includes(a) ? state.algorithms.filter((x) => x !== a) : [...state.algorithms, a];
      refreshAll();
    });
  }
  effortSeg.addEventListener("click", (ev) => {
    const b = (ev.target as Element).closest("button");
    if (!b?.dataset.value) return;
    state.effort = b.dataset.value as EffortName;
    refreshAll();
  });
  stopBox.addEventListener("change", () => {
    state.stopAtBestKnown = stopBox.checked;
  });
  seedInput.addEventListener("change", () => {
    const v = Math.round(Number(seedInput.value));
    if (Number.isFinite(v)) state.seed = Math.min(MAX_SEED, Math.max(0, v));
    seedInput.value = String(state.seed);
    refreshAll();
  });
  diceBtn.addEventListener("click", () => {
    state.seed = randomSeed(Math.random);
    seedInput.value = String(state.seed);
    refreshAll();
  });
  for (const field of paramFields.values()) {
    field.addEventListener(field instanceof HTMLSelectElement ? "change" : "input", () => {
      onParamInput(field);
    });
  }
  resetParams.addEventListener("click", () => {
    for (const [k, field] of paramFields) {
      const [alg = "", key = ""] = k.split(".");
      field.value = fmtParam(defaultParams(alg as Algorithm).get(key));
    }
    paramErrors.clear();
    overrideMaps.clear();
    state.overrides = {};
    refreshCard();
  });
  runBtn.addEventListener("click", onRun);
  cancelBtn.addEventListener("click", () => {
    pool.cancel();
  });
  shareBtn.addEventListener("click", () => {
    const p = parsed();
    if (!p.ok) return;
    const query = encodeShare({ sequence: p.sequence, dims: dimsOf(state.lattice), algorithms: ALGORITHM_ORDER.filter((a) => state.algorithms.includes(a)), effort: state.effort, seed: state.seed });
    const base = deps.pageUrl ?? `${location.origin}${location.pathname}`;
    copyText(`${base}?${query}`).then(
      () => {
        showToast("Link copied: it reopens these inputs and seed");
      },
      () => {
        showToast("Could not copy the link");
      },
    );
  });
  exportBtn.addEventListener("click", () => {
    exportMenu.hidden = !exportMenu.hidden;
    exportBtn.setAttribute("aria-expanded", String(!exportMenu.hidden));
  });
  exportMenu.addEventListener("click", (ev) => {
    const item = (ev.target as Element).closest<HTMLElement>("[data-format]");
    if (!item) return;
    closeMenu();
    const format = item.dataset.format;
    if (format === "json") download("proteinfold-results.json", resultsJson());
    else if (format === "svg") download("proteinfold-folds.svg", foldsSvg());
    else if (format === "png") {
      void foldsPng().then((blob) => {
        if (blob) download("proteinfold-folds.png", blob);
      });
    }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeMenu();
  });
  switchBtn.addEventListener("click", () => {
    presentation = !presentation;
    editInputs = false;
    refreshMode();
  });
  editBtn.addEventListener("click", () => {
    editInputs = true;
    refreshMode();
  });

  // ---- start ----
  refreshMode();
  refreshAll();
  pool.warmup();

  return {
    destroy(): void {
      window.removeEventListener("hashchange", route);
      for (const p of panels.values()) p.dispose();
      pool.cancel();
      root.replaceChildren();
    },
  };
}

