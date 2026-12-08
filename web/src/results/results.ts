// Paper-results models (PRD FR-W1, FR-W2; PFOLD-DOM-016): checked parses of the files written by
// hpfold_tools.export_web, the dashboard rows and the replay of recorded runs. Every number shown
// comes from these files; nothing is typed in by hand.

import { fmtInt, fmtSeconds } from "../app/format";
import { ALGORITHM_ORDER, formatEnergy, type Benchmark } from "../solver/options";
import type { Algorithm } from "../worker/protocol";
import { contacts, decode, energy, isValid, type Vec } from "./geometry";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => Number.isInteger(v);
const numOrNull = (v: unknown): v is number | null => v === null || isNum(v);
const intOrNull = (v: unknown): v is number | null => v === null || isInt(v);
const isText = (v: unknown, max = 100): v is string => typeof v === "string" && v.length <= max;
const MOVES = /^[FLRUD]*$/;

/** Methods with recorded runs on the site: the three algorithms of the live solver (ACO-LS was
 * removed from the site and the paper, spec PFOLD-DOM-028). */
export type Method = Algorithm;
const METHODS: readonly string[] = ALGORITHM_ORDER;
const isMethod = (v: unknown): v is Method => typeof v === "string" && METHODS.includes(v);

export interface SummaryEntry {
  variant: string;
  seq_id: string;
  runs: number;
  best: number | null;
  mean: number | null;
  std: number | null;
  median: number | null;
  worst: number | null;
  success_rate: number;
  evals_to_best_success: number | null;
  runtime_mean: number;
}

export interface PairEntry {
  seq_id: string;
  a: string;
  b: string;
  p_holm_global: number | null; // null when the export had NaN (e.g. both samples empty)
  a12: number | null;
}

const MAX_ROWS = 20_000;

export interface Summary {
  experiments: Map<string, { summary: SummaryEntry[]; pairwise: PairEntry[] }>;
}

function toSummaryEntry(v: unknown): SummaryEntry | null {
  if (!isObj(v)) return null;
  const ok = isText(v.variant) && isText(v.seq_id) && isInt(v.runs) && numOrNull(v.best) && numOrNull(v.mean) && numOrNull(v.std) &&
    numOrNull(v.median) && numOrNull(v.worst) && isNum(v.success_rate) && numOrNull(v.evals_to_best_success) && isNum(v.runtime_mean);
  if (!ok) return null;
  return {
    variant: v.variant as string, seq_id: v.seq_id as string, runs: v.runs as number, best: v.best as number | null, mean: v.mean as number | null,
    std: v.std as number | null, median: v.median as number | null, worst: v.worst as number | null, success_rate: v.success_rate as number,
    evals_to_best_success: v.evals_to_best_success as number | null, runtime_mean: v.runtime_mean as number,
  };
}

function toPair(v: unknown): PairEntry | null {
  if (!isObj(v) || !isText(v.seq_id) || !isText(v.a) || !isText(v.b) || !numOrNull(v.p_holm_global) || !numOrNull(v.a12)) return null;
  return { seq_id: v.seq_id, a: v.a, b: v.b, p_holm_global: v.p_holm_global, a12: v.a12 };
}

/** Checked summary.json, or null if anything is malformed. Never throws. */
export function parseSummary(json: unknown): Summary | null {
  if (!isObj(json) || !isObj(json.experiments)) return null;
  const experiments = new Map<string, { summary: SummaryEntry[]; pairwise: PairEntry[] }>();
  for (const [name, exp] of Object.entries(json.experiments)) {
    if (!isObj(exp) || !Array.isArray(exp.summary) || !Array.isArray(exp.pairwise)) return null;
    if (exp.summary.length > MAX_ROWS || exp.pairwise.length > MAX_ROWS) return null;
    const summary = exp.summary.map(toSummaryEntry);
    const pairwise = exp.pairwise.map(toPair);
    if (!summary.every((s): s is SummaryEntry => s !== null) || !pairwise.every((p): p is PairEntry => p !== null)) return null;
    experiments.set(name, { summary, pairwise });
  }
  return { experiments };
}

const signed = (x: number, digits: number): string => (x < 0 ? `−${(-x).toFixed(digits)}` : x.toFixed(digits));
const energyText = (x: number | null): string => (x === null ? "NA" : Number.isInteger(x) ? formatEnergy(x) : signed(x, 1));

export interface SummaryRow {
  algorithm: string;
  runs: number;
  best: string;
  mean: string;
  median: string;
  worst: string;
  success: string;
  evalsToBest: string;
  runtime: string;
  isBestMean: boolean;
}

const ORDER: readonly string[] = ALGORITHM_ORDER;
/** Display order of variants everywhere: GA, ACO, PSO, then anything else. */
export const variantRank = (variant: string): number => (ORDER.includes(variant) ? ORDER.indexOf(variant) : ORDER.length);
const rank = variantRank;

export function summaryRows(summary: Summary | null, experiment: string, seqId: string): SummaryRow[] {
  const entries = (summary?.experiments.get(experiment)?.summary ?? []).filter((s) => s.seq_id === seqId).sort((a, b) => rank(a.variant) - rank(b.variant));
  const means = entries.map((e) => e.mean).filter((m): m is number => m !== null);
  const bestMean = means.length > 0 ? Math.min(...means) : null;
  return entries.map((e) => ({
    algorithm: e.variant,
    runs: e.runs,
    best: energyText(e.best),
    mean: e.mean === null ? "NA" : e.std === null ? signed(e.mean, 2) : `${signed(e.mean, 2)} ± ${e.std.toFixed(2)}`,
    median: energyText(e.median),
    worst: energyText(e.worst),
    success: `${String(Math.round(e.success_rate * e.runs))} / ${String(e.runs)}`,
    evalsToBest: e.evals_to_best_success === null ? "NA" : fmtInt(e.evals_to_best_success),
    runtime: fmtSeconds(e.runtime_mean),
    isBestMean: e.mean !== null && e.mean === bestMean,
  }));
}

export interface PairRow {
  pair: string;
  p: string;
  a12: string;
  verdict: string;
}

/** Pairwise tests: Holm-corrected (global) permutation p and Vargha-Delaney A12 = P(a beats b). */
export function pairRows(summary: Summary | null, experiment: string, seqId: string): PairRow[] {
  return (summary?.experiments.get(experiment)?.pairwise ?? [])
    .filter((p) => p.seq_id === seqId)
    .map((p) => {
      const { p_holm_global: pv, a12 } = p;
      if (pv === null || a12 === null) return { pair: `${p.a} vs ${p.b}`, p: "NA", a12: "NA", verdict: "NA" };
      return {
        pair: `${p.a} vs ${p.b}`,
        // three decimals, so a significant 0.0465 never reads as "0.05"
        p: pv < 0.001 ? "< 0.001" : pv.toFixed(3),
        a12: a12.toFixed(2),
        verdict: pv < 0.05 ? `${a12 > 0.5 ? p.a : p.b} better` : "No significant difference",
      };
    });
}

// ------------------------------------------------------------------- replay ----

export interface TraceRef {
  file: string;
  algorithm: Method;
  seq_id: string;
  seed: number;
  kind: "best" | "median";
  n: number;
  dim: 2 | 3;
  best_energy: number | null;
  best_known: number | null;
}

const TRACE_FILE = /^traces\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.json$/;

function toRef(v: unknown): TraceRef | null {
  if (!isObj(v)) return null;
  const ok = typeof v.file === "string" && TRACE_FILE.test(v.file) && !v.file.includes("..") && isMethod(v.algorithm) && isText(v.seq_id) && isInt(v.seed) && (v.kind === "best" || v.kind === "median") &&
    isInt(v.n) && (v.dim === 2 || v.dim === 3) && intOrNull(v.best_energy) && intOrNull(v.best_known);
  if (!ok) return null;
  return {
    file: v.file as string, algorithm: v.algorithm as Method, seq_id: v.seq_id as string, seed: v.seed as number, kind: v.kind as "best" | "median",
    n: v.n as number, dim: v.dim as 2 | 3, best_energy: v.best_energy as number | null, best_known: v.best_known as number | null,
  };
}

export function parseIndex(json: unknown): TraceRef[] | null {
  if (!isObj(json) || !Array.isArray(json.traces) || json.traces.length > MAX_ROWS) return null;
  const refs = json.traces.map(toRef);
  return refs.every((r): r is TraceRef => r !== null) ? refs : null;
}

export interface TraceFrame {
  evals: number;
  budget: number;
  best_energy: number | null;
  best_moves: string | null;
  matrix: number[][];
}

export interface Trace {
  meta: { algorithm: Method; seq_id: string; sequence: string; dim: 2 | 3; seed: number; kind: string; budget: number; best_energy: number | null; best_known: number | null };
  frames: TraceFrame[];
}

/** A frame is accepted only if its moves fit the lattice and the chain, and its recorded energy
 * equals the energy of its decoded fold, so the replay can never show an inconsistent fold. */
function toFrame(v: unknown, sequence: string, dim: 2 | 3): TraceFrame | null {
  if (!isObj(v)) return null;
  const alphabet = dim === 2 ? /^[FLR]*$/ : MOVES;
  const ok = isInt(v.evals) && v.evals >= 0 && isInt(v.budget) && v.budget >= 1 && intOrNull(v.best_energy) &&
    (v.best_moves === null || (typeof v.best_moves === "string" && alphabet.test(v.best_moves) && v.best_moves.length === sequence.length - 2)) &&
    Array.isArray(v.matrix) && v.matrix.length <= sequence.length &&
    v.matrix.every((row) => Array.isArray(row) && row.length <= 5 && row.every(isNum));
  if (!ok) return null;
  const moves = v.best_moves as string | null;
  if (moves !== null && energy(sequence, decode(moves).slice(0, sequence.length)) !== v.best_energy) return null;
  return { evals: v.evals as number, budget: v.budget as number, best_energy: v.best_energy as number | null, best_moves: moves, matrix: v.matrix as number[][] };
}

export function parseTrace(json: unknown): Trace | null {
  if (!isObj(json) || !isObj(json.meta) || !Array.isArray(json.frames) || json.frames.length === 0 || json.frames.length > 5000) return null;
  const m = json.meta;
  const metaOk = isMethod(m.algorithm) && isText(m.seq_id) && typeof m.sequence === "string" &&
    /^[HP]{3,200}$/.test(m.sequence) && (m.dim === 2 || m.dim === 3) && isInt(m.seed) && isText(m.kind) && isInt(m.budget) && m.budget >= 1 &&
    intOrNull(m.best_energy) && intOrNull(m.best_known);
  if (!metaOk) return null;
  const sequence = m.sequence as string;
  const dim = m.dim as 2 | 3;
  const frames = json.frames.map((f) => toFrame(f, sequence, dim));
  if (!frames.every((f): f is TraceFrame => f !== null)) return null;
  return {
    meta: {
      algorithm: m.algorithm as Method, seq_id: m.seq_id as string, sequence: m.sequence as string, dim: m.dim as 2 | 3, seed: m.seed as number,
      kind: m.kind as string, budget: m.budget as number, best_energy: m.best_energy as number | null, best_known: m.best_known as number | null,
    },
    frames,
  };
}

export interface ReplayState {
  frame: TraceFrame;
  energy: number | null;
  fold: { coords: Vec[]; contacts: [number, number][] } | null;
  points: [number, number][];
  progress: number; // position in the replay, 0..1
}

/** Everything the replay shows at frame i: best fold so far, its energy, the curve up to i. */
export function replayState(trace: Trace, i: number): ReplayState {
  const frame = trace.frames.at(i);
  if (!Number.isInteger(i) || i < 0 || !frame) throw new RangeError("frame index out of range");
  const points: [number, number][] = [];
  for (const f of trace.frames.slice(0, i + 1)) {
    if (f.best_energy !== null && points.at(-1)?.[1] !== f.best_energy) points.push([f.evals, f.best_energy]);
  }
  let fold: ReplayState["fold"] = null;
  if (frame.best_moves !== null) {
    const coords = decode(frame.best_moves).slice(0, trace.meta.sequence.length);
    if (isValid(coords)) fold = { coords, contacts: contacts(trace.meta.sequence, coords) };
  }
  return { frame, energy: frame.best_energy, fold, points, progress: (i + 1) / trace.frames.length };
}

/** Evaluation count shown by a synchronized replay: the last frame at or before `evals` (frame 0
 * before the first one). Frames are recorded in increasing evaluation order. */
export function frameAtEvals(trace: Trace, evals: number): number {
  let lo = 0;
  let hi = trace.frames.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if ((trace.frames.at(mid)?.evals ?? Infinity) <= evals) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// ----------------------------------------------------------------- overview ----

/** The two studies of the Paper results tab (spec PFOLD-DOM-024): GA, ACO, PSO and GWO in 2D and 3D; the
 * merged four-method studies (one Holm family each) when exported, else the three-method ones. */
export interface Study {
  key: "2d" | "3d";
  label: string;
  summary: readonly string[]; // first one present in summary.json wins
  traces: readonly string[]; // trace indexes (traces/<name>/index.json) for the replay
  defaultSeq: string;
}
export const STUDIES: readonly Study[] = [
  { key: "2d", label: "2D main study", summary: ["study_2d", "main_2d"], traces: ["main_2d", "gwo_2d"], defaultSeq: "S1-7" },
  { key: "3d", label: "3D extension", summary: ["study_3d", "ext_3d"], traces: ["ext_3d", "gwo_3d"], defaultSeq: "S2-1" },
];

export function summaryExperiment(summary: Summary | null, study: Study): string | null {
  return study.summary.find((name) => summary?.experiments.has(name)) ?? null;
}

export interface OverviewCell {
  variant: string;
  mean: number | null;
  gap: number | null; // mean final energy minus the best-known energy (0 = every run reached it); null = NA
  success: string; // "k / runs"
}

export interface OverviewRow {
  seqId: string;
  n: number;
  bestKnown: number;
  cells: OverviewCell[];
  bestVariants: string[]; // lowest mean (ties kept); empty when every mean is NA
}

const seqNumber = (id: string): number => Number(id.split("-").at(1) ?? NaN);

/** One row per benchmark of an experiment, ordered by length (then id), variants in display order. */
export function overviewRows(summary: Summary | null, experiment: string, benchmarks: readonly Benchmark[]): OverviewRow[] {
  const entries = summary?.experiments.get(experiment)?.summary ?? [];
  const rows: OverviewRow[] = [];
  for (const seqId of new Set(entries.map((e) => e.seq_id))) {
    const bench = benchmarks.find((b) => b.id === seqId);
    if (!bench) continue;
    const cells = entries
      .filter((e) => e.seq_id === seqId)
      .sort((a, b) => variantRank(a.variant) - variantRank(b.variant))
      .map((e) => ({
        variant: e.variant,
        mean: e.mean,
        gap: e.mean === null ? null : e.mean - bench.best_known_energy,
        success: `${String(Math.round(e.success_rate * e.runs))} / ${String(e.runs)}`,
      }));
    const means = cells.map((c) => c.mean).filter((m): m is number => m !== null);
    const best = means.length > 0 ? Math.min(...means) : null;
    rows.push({ seqId, n: bench.length, bestKnown: bench.best_known_energy, cells, bestVariants: cells.filter((c) => c.mean !== null && c.mean === best).map((c) => c.variant) });
  }
  return rows.sort((a, b) => a.n - b.n || seqNumber(a.seqId) - seqNumber(b.seqId));
}
