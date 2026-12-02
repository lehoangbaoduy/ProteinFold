// Race state of the Live solver (design handoff README §The race, §Race panel, §Comparison
// table; PFOLD-DOM-014). A pure reducer over SolverPool events plus the view texts derived from
// it, so every visible string is unit-tested without a browser. A missing energy is NA, never 0.

import { benchmarkFor, formatEnergy, gapBadge, sourceLabel, type Benchmark, type Dim, type EffortName } from "../solver/options";
import type { PoolEvent } from "../worker/pool";
import type { Algorithm, Coord, Frame, Pair, RunResultData } from "../worker/protocol";
import { contactsText, fmtElapsed, fmtInt, fmtSeconds } from "./format";

export type PanelStatus = "running" | "finished" | "cancelled" | "nofold" | "error";

export interface RaceMeta {
  sequence: string;
  n: number;
  effort: EffortName;
  budget: number;
  seed: number;
  dims: Dim[];
  algorithms: Algorithm[];
  benchmarks: readonly Benchmark[];
}

export interface Panel {
  id: string;
  algorithm: Algorithm;
  dim: Dim;
  status: PanelStatus;
  frame: Frame | null;
  result: RunResultData | null;
  errorText: string | null;
  started: boolean; // a worker picked the job up (a queued job may be cancelled before that)
  startedAt: number; // ms
  stoppedAt: number | null; // ms
  points: [number, number][]; // (evaluations, best energy) at each improvement
}

export interface RaceState {
  meta: RaceMeta;
  panels: readonly Panel[];
}

export interface BadgeView {
  kind: "reached" | "better" | "gap" | "na";
  text: string;
}

export interface PanelView {
  id: string;
  algorithm: Algorithm;
  dim: Dim;
  status: PanelStatus;
  latticeLabel: string;
  statusLabel: string;
  energyText: string;
  contactsText: string;
  badge: BadgeView | null;
  noRefText: string | null;
  fold: { coords: Coord[]; contacts: Pair[] } | null;
  showNoFold: boolean;
  noFoldText: string;
  showError: boolean;
  errorText: string;
  showCancelledTag: boolean;
  showCharts: boolean;
  chart: { points: [number, number][]; now: number; budget: number; bestKnown: number | null };
  matrix: number[][];
  heatTitle: string;
  progress: { fraction: number; text: string; elapsedText: string; done: boolean };
  stopNote: string | null;
  showMetrics: boolean;
  metrics: { k: string; v: string }[];
  moves: string;
}

export const SERIES_NAME: Readonly<Record<Algorithm, string>> = {
  GA: "Genetic algorithm",
  ACO: "Ant colony optimisation",
  PSO: "Particle swarm (probability-based)",
  GWO: "Grey wolf (discrete GWO)",
};

const HEAT_TITLE: Readonly<Record<Algorithm, string>> = {
  GA: "Population move frequency",
  ACO: "Pheromone (normalised)",
  PSO: "Move probabilities",
  GWO: "Pack move frequency",
};

const STATUS_LABEL: Readonly<Record<PanelStatus, string>> = {
  running: "Running",
  finished: "Finished",
  nofold: "Finished · no valid fold",
  cancelled: "Cancelled",
  error: "Error",
};

const DASH = "—";

function parseId(id: string): { algorithm: Algorithm; dim: Dim } {
  const match = /^(GA|ACO|PSO|GWO)-([23])d$/.exec(id);
  if (!match) throw new Error(`unexpected job id ${id}`);
  return { algorithm: match[1] as Algorithm, dim: Number(match[2]) as Dim };
}

export function startRace(meta: RaceMeta, jobs: readonly { id: string }[], now: number): RaceState {
  const panels = jobs.map(({ id }): Panel => {
    const { algorithm, dim } = parseId(id);
    return { id, algorithm, dim, status: "running", frame: null, result: null, errorText: null, started: false, startedAt: now, stoppedAt: null, points: [] };
  });
  return { meta, panels };
}

function improvedPoints(points: [number, number][], frame: Frame): [number, number][] {
  if (frame.best_energy === null) return points;
  const last = points.at(-1);
  return last && last[1] === frame.best_energy ? points : [...points, [frame.evals, frame.best_energy]];
}

/** The improvements in a result's history (Python records one point per iteration). */
function historyPoints(result: RunResultData): [number, number][] {
  const out: [number, number][] = [];
  for (const [e, energy] of result.history) {
    if (energy === null) continue;
    const last = out.at(-1);
    if (!last || last[1] !== energy) out.push([e, energy]);
  }
  return out;
}

function update(state: RaceState, id: string, change: (p: Panel) => Panel): RaceState {
  if (!state.panels.some((p) => p.id === id)) return state;
  return { ...state, panels: state.panels.map((p) => (p.id === id ? change(p) : p)) };
}

/**
 * The next race state after one pool event (the input state is never modified). Only running
 * panels change: the first terminal event (done, error, cancelled) wins and anything that
 * arrives after it - a late frame, started, or a second terminal event - is ignored.
 */
export function applyEvent(state: RaceState, event: PoolEvent, now: number): RaceState {
  if (event.kind === "loading" || event.kind === "ready" || event.kind === "unavailable") return state;
  const panel = state.panels.find((p) => p.id === event.id);
  if (!panel || panel.status !== "running") return state;
  switch (event.kind) {
    case "started":
      return update(state, event.id, (p) => ({ ...p, started: true, startedAt: now }));
    case "frame":
      return update(state, event.id, (p) => ({ ...p, frame: event.frame, points: improvedPoints(p.points, event.frame) }));
    case "done":
      return update(state, event.id, (p) => ({
        ...p,
        status: event.result.best_moves === null ? "nofold" : "finished",
        result: event.result,
        points: historyPoints(event.result),
        stoppedAt: now,
      }));
    case "error":
      return update(state, event.id, (p) => ({ ...p, status: "error", errorText: event.message, stoppedAt: now }));
    case "cancelled":
      return update(state, event.id, (p) => ({ ...p, status: "cancelled", frame: event.lastFrame ?? p.frame, stoppedAt: now }));
  }
}

// ------------------------------------------------------------------ derived ----

function panelById(state: RaceState, id: string): Panel {
  const panel = state.panels.find((p) => p.id === id);
  if (!panel) throw new Error(`no panel ${id}`);
  return panel;
}

function energyOf(p: Panel): number | null {
  if (p.status === "error") return null;
  return p.result ? p.result.best_energy : (p.frame?.best_energy ?? null);
}

function contactsOf(p: Panel): number | null {
  if (p.result) return p.result.n_contacts;
  return p.frame && p.frame.best_moves !== null ? p.frame.best_contacts.length : null;
}

function evaluationsOf(p: Panel): number {
  return p.result ? p.result.evaluations : (p.frame?.evals ?? 0);
}

function secondsOf(p: Panel, now: number): number {
  if (p.result && (p.status === "finished" || p.status === "nofold")) return p.result.runtime_s;
  return Math.max(0, ((p.stoppedAt ?? now) - p.startedAt) / 1000);
}

function badgeText(energy: number | null, bestKnown: number): BadgeView {
  const bk = formatEnergy(bestKnown);
  if (energy === null) return { kind: "na", text: `NA · best known ${bk}` };
  const badge = gapBadge(energy, bestKnown);
  switch (badge.kind) {
    case "reached":
      return { kind: "reached", text: `Reached best known ${bk}` };
    case "better":
      return { kind: "better", text: `Better than best known ${bk}` };
    case "gap":
      return { kind: "gap", text: `Gap ${String(badge.gap)} from best known ${bk}` };
    case "na":
      return { kind: "na", text: `NA · best known ${bk}` };
  }
}

function anyBenchmark(meta: RaceMeta): Benchmark | undefined {
  return benchmarkFor(meta.sequence, 2, meta.benchmarks) ?? benchmarkFor(meta.sequence, 3, meta.benchmarks);
}

export function panelView(state: RaceState, id: string, now: number): PanelView {
  const p = panelById(state, id);
  const { meta } = state;
  const isError = p.status === "error";
  const bench = benchmarkFor(meta.sequence, p.dim, meta.benchmarks);
  const other = anyBenchmark(meta);
  const energy = energyOf(p);
  const contacts = contactsOf(p);
  const evals = evaluationsOf(p);
  const seconds = secondsOf(p, now);
  const done = p.status !== "running";
  const coords = p.result ? p.result.coords : (p.frame?.best_coords ?? null);
  const fold = isError || p.status === "nofold" || coords === null || coords.length === 0
    ? null
    : { coords, contacts: p.result ? p.result.contacts : (p.frame?.best_contacts ?? []) };
  const neverStarted = p.status === "cancelled" && !p.started && p.frame === null;
  const stoppedEarly = p.status === "finished" && p.result !== null && p.result.target_reached && evals < meta.budget;
  const valid = p.result ? p.result.valid : p.frame !== null && p.frame.best_moves !== null;
  const evalsToBest = p.result?.evals_to_best ?? null;

  return {
    id: p.id,
    algorithm: p.algorithm,
    dim: p.dim,
    status: p.status,
    latticeLabel: p.dim === 2 ? "2D square" : "3D cubic",
    statusLabel: STATUS_LABEL[p.status],
    energyText: isError ? DASH : formatEnergy(energy),
    contactsText: contactsText(contacts, p.status),
    badge: bench && !isError ? badgeText(energy, bench.best_known_energy) : null,
    noRefText: !bench && other && energy !== null ? `No ${String(p.dim)}D reference for ${other.id}` : null,
    fold,
    showNoFold: p.status === "nofold",
    noFoldText: `The search used all ${fmtInt(meta.budget)} evaluations without finding a self-avoiding fold. The energy is reported as NA, not 0.`,
    showError: isError,
    errorText: p.errorText ?? "The solver failed unexpectedly.",
    showCancelledTag: p.status === "cancelled" && fold !== null,
    showCharts: !isError,
    chart: { points: p.points, now: evals, budget: meta.budget, bestKnown: bench ? bench.best_known_energy : null },
    matrix: p.frame?.matrix ?? [],
    heatTitle: HEAT_TITLE[p.algorithm],
    progress: {
      fraction: meta.budget > 0 ? Math.min(1, evals / meta.budget) : 0,
      text: `${fmtInt(evals)} / ${fmtInt(meta.budget)} evaluations`,
      elapsedText: neverStarted ? "Not started" : fmtElapsed(p.status, seconds),
      done,
    },
    stopNote: stoppedEarly
      ? "Stopped early: the best known energy was reached."
      : neverStarted
        ? "Cancelled before it started."
        : p.status === "cancelled"
          ? "Cancelled: the best fold so far is kept."
          : null,
    showMetrics: done && !isError,
    metrics: [
      { k: "Energy E", v: formatEnergy(energy) },
      { k: "H–H contacts", v: contacts === null ? "NA" : String(contacts) },
      { k: "Valid", v: valid ? "Yes" : "No" },
      { k: "Evaluations used", v: fmtInt(evals) },
      { k: "Evaluations to best", v: evalsToBest === null ? "NA" : fmtInt(evalsToBest) },
      { k: "Runtime", v: fmtSeconds(seconds) },
      { k: "Seed", v: String(meta.seed) },
    ],
    moves: p.result?.best_moves ?? p.frame?.best_moves ?? "NA",
  };
}

export function runningCount(state: RaceState): number {
  return state.panels.filter((p) => p.status === "running").length;
}

export function allStopped(state: RaceState): boolean {
  return state.panels.length > 0 && runningCount(state) === 0;
}

export function raceProgress(state: RaceState): string {
  const total = state.panels.length;
  const stopped = total - runningCount(state);
  return stopped === total ? `All ${String(total)} runs stopped` : `${String(stopped)} of ${String(total)} runs finished`;
}

export interface GroupView {
  dim: Dim;
  title: string;
  subtitle: string;
  progressText: string;
  badge: BadgeView | null;
  refNote: string;
}

export function groupView(state: RaceState, dim: Dim): GroupView {
  const panels = state.panels.filter((p) => p.dim === dim);
  const stopped = panels.filter((p) => p.status !== "running").length;
  const bench = benchmarkFor(state.meta.sequence, dim, state.meta.benchmarks);
  const other = anyBenchmark(state.meta);
  const energies = panels.map(energyOf).filter((e): e is number => e !== null);
  const best = energies.length > 0 ? Math.min(...energies) : null;
  let refNote = "Not a benchmark sequence, so there is no reference energy.";
  if (bench) {
    const source = bench.sources[0];
    refNote = `${bench.id} · best known ${formatEnergy(bench.best_known_energy)}${source ? ` · ${sourceLabel(source)}` : ""}`;
  } else if (other) {
    refNote = `${other.id} is a ${String(other.dim)}D benchmark, so there is no ${String(dim)}D reference energy.`;
  }
  return {
    dim,
    title: dim === 2 ? "2D square lattice" : "3D cubic lattice",
    subtitle: `${String(panels.length)} runs`,
    progressText: `${String(stopped)} of ${String(panels.length)} finished`,
    badge: bench && best !== null ? badgeText(best, bench.best_known_energy) : null,
    refNote,
  };
}

export interface ComparisonRow {
  id: string;
  algorithm: Algorithm;
  energyText: string;
  contacts: string;
  valid: string;
  evalsUsed: string;
  evalsToBest: string;
  runtime: string;
  statusLabel: string;
  moves: string;
  isBest: boolean;
}

/** One row per panel of the lattice; the lowest valid energy is marked as the best row(s). */
export function comparisonRows(state: RaceState, dim: Dim, now = 0): ComparisonRow[] {
  const panels = state.panels.filter((p) => p.dim === dim);
  const energies = panels.map(energyOf).filter((e): e is number => e !== null);
  const best = energies.length > 0 ? Math.min(...energies) : null;
  return panels.map((p) => {
    const view = panelView(state, p.id, now);
    const isError = p.status === "error";
    const energy = energyOf(p);
    const metric = (k: string): string => view.metrics.find((m) => m.k === k)?.v ?? DASH;
    return {
      id: p.id,
      algorithm: p.algorithm,
      energyText: view.energyText,
      contacts: isError ? "NA" : metric("H–H contacts"),
      valid: isError ? DASH : metric("Valid"),
      evalsUsed: isError ? DASH : metric("Evaluations used"),
      evalsToBest: isError ? DASH : metric("Evaluations to best"),
      runtime: isError ? DASH : metric("Runtime"),
      statusLabel: view.statusLabel,
      moves: isError ? DASH : view.moves,
      isBest: !isError && energy !== null && energy === best,
    };
  });
}
