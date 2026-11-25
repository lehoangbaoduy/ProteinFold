// Input-card logic of the Live solver (design handoff README §3 Input card, §4b; PFOLD-DOM-015).
// Pure functions over the input state, so every hint, estimate and summary is unit-tested.

import { budgetFor, parseSequence } from "../solver/input";
import {
  ALGORITHM_ORDER,
  benchmarkFor,
  estimateSeconds,
  type Benchmark,
  type Defaults,
  type Dim,
  type EffortName,
  type Overrides,
} from "../solver/options";
import type { Algorithm, ParamValue } from "../worker/protocol";
import { fmtDuration, fmtInt } from "./format";

export type Lattice = "2D" | "3D" | "Both";
export type RuntimeStatus = "loading" | "ready" | "failed";

export interface InputState {
  sequenceText: string;
  lattice: Lattice;
  algorithms: Algorithm[];
  effort: EffortName;
  seed: number;
  stopAtBestKnown: boolean;
  overrides: Overrides;
}

export interface HintContext {
  state: InputState;
  defaults: Defaults;
  benchmarks: readonly Benchmark[];
  runtime: RuntimeStatus;
  running: number;
  total: number;
  paramError: string | null;
}

export interface Hint {
  text: string;
  error: boolean;
  canRun: boolean;
}

export function dimsOf(lattice: Lattice): Dim[] {
  return lattice === "2D" ? [2] : lattice === "3D" ? [3] : [2, 3];
}

function selected(state: InputState): Algorithm[] {
  return ALGORITHM_ORDER.filter((a) => state.algorithms.includes(a));
}

function slowestSeconds(n: number, budget: number, algorithms: readonly Algorithm[]): number {
  const algs = algorithms.length > 0 ? algorithms : ALGORITHM_ORDER;
  return Math.max(...algs.map((a) => estimateSeconds(n, budget, a)));
}

function presetOf(state: InputState, defaults: Defaults) {
  return defaults.effort.find((e) => e.name === state.effort) ?? defaults.effort[0];
}

/** The hint next to Run, in the handoff's priority order; Run is enabled only on the ready line. */
export function runHint(ctx: HintContext): Hint {
  const blocked = (text: string, error = false): Hint => ({ text, error, canRun: false });
  if (ctx.runtime === "loading") return blocked("Run becomes available when the solver has loaded.");
  if (ctx.runtime === "failed") return blocked("The solver is unavailable.");
  if (ctx.running > 0) return blocked(`${String(ctx.running)} of ${String(ctx.total)} runs still searching.`);
  if (ctx.state.sequenceText.trim() === "") return blocked("Enter a sequence to run.");
  const parsed = parseSequence(ctx.state.sequenceText);
  if (!parsed.ok) return blocked("Fix the sequence to run.");
  const algorithms = selected(ctx.state);
  if (algorithms.length === 0) return blocked("Choose at least one algorithm.");
  if (ctx.paramError !== null) return blocked(ctx.paramError, true);
  const runs = algorithms.length * dimsOf(ctx.state.lattice).length;
  const preset = presetOf(ctx.state, ctx.defaults);
  const budget = preset ? budgetFor(parsed.sequence.length, preset) : 0;
  const estimate = fmtDuration(slowestSeconds(parsed.sequence.length, budget, algorithms));
  // E5: with fewer than two H residues no contact can form; the run is allowed but the page says so.
  const hCount = parsed.sequence.split("").filter((c) => c === "H").length;
  const note = hCount < 2 ? " · No H–H contact is possible (fewer than two H), so every fold has energy 0." : "";
  return { text: `${String(runs)} run${runs === 1 ? "" : "s"} side by side · ${estimate}${note}`, error: false, canRun: true };
}

/** Second line of each effort option: the slowest selected run's estimate, or the constant c. */
export function effortLabels(state: InputState, defaults: Defaults): string[] {
  const parsed = parseSequence(state.sequenceText);
  return defaults.effort.map((preset) => {
    if (!parsed.ok) return `c = ${String(preset.c)}`;
    const n = parsed.sequence.length;
    return fmtDuration(slowestSeconds(n, budgetFor(n, preset), selected(state)));
  });
}

export function budgetLine(state: InputState, defaults: Defaults): string {
  const preset = presetOf(state, defaults);
  if (!preset) return "";
  const parsed = parseSequence(state.sequenceText);
  if (!parsed.ok) return `Budget per run: max(${fmtInt(preset.min)}, c·n²) evaluations`;
  const budget = budgetFor(parsed.sequence.length, preset);
  return `Budget per run: ${fmtInt(budget)} evaluations, max(${fmtInt(preset.min)}, ${String(preset.c)}·n²)`;
}

function benchmarkOf(sequence: string, benchmarks: readonly Benchmark[]): Benchmark | undefined {
  return benchmarkFor(sequence, 2, benchmarks) ?? benchmarkFor(sequence, 3, benchmarks);
}

export function raceSummary(sequence: string, effort: EffortName, budget: number, benchmarks: readonly Benchmark[]): string {
  const bench = benchmarkOf(sequence, benchmarks);
  return [bench?.id, `n = ${String(sequence.length)}`, effort, `${fmtInt(budget)} evaluations per run`].filter(Boolean).join(" · ");
}

export function optionsSummary(state: InputState): string {
  const lattice = state.lattice === "Both" ? "2D + 3D" : state.lattice;
  return [lattice, selected(state).join(", "), state.effort, `seed ${String(state.seed)}`].join(" · ");
}

export function presentationLabel(sequence: string, benchmarks: readonly Benchmark[]): string {
  const bench = benchmarkOf(sequence, benchmarks);
  return ["Sequence", bench?.id, `n = ${String(sequence.length)}`].filter(Boolean).join(" · ");
}

/** The preset <select> follows the textarea: the matching benchmark id, else "" (placeholder). */
export function presetValue(text: string, benchmarks: readonly Benchmark[]): string {
  const parsed = parseSequence(text);
  return parsed.ok ? (benchmarkOf(parsed.sequence, benchmarks)?.id ?? "") : "";
}

export interface QuickPick {
  id: string;
  detail: string;
  sequence: string;
}

const QUICK_PICK_IDS = ["S1-1", "S1-2", "S1-3", "S2-1"];

export function quickPicks(benchmarks: readonly Benchmark[]): QuickPick[] {
  return QUICK_PICK_IDS.map((id) => benchmarks.find((b) => b.id === id))
    .filter((b): b is Benchmark => b !== undefined)
    .map((b) => ({ id: b.id, detail: `${String(b.dim)}D · n = ${String(b.length)}`, sequence: b.sequence }));
}

const NUMBER_CHARS = /^[0-9eE.+-]+$/; // decimal only: no hex, no Infinity, no whitespace inside

/** Text of an Advanced field -> value of the default's type (validated later by overrideError). */
export function parseParamText(raw: string, base: ParamValue | undefined): { ok: true; value: ParamValue } | { ok: false } {
  const text = raw.trim();
  if (typeof base === "string") return { ok: true, value: text };
  if (text === "") return base === null ? { ok: true, value: null } : { ok: false };
  if (!NUMBER_CHARS.test(text)) return { ok: false };
  const value = Number(text); // NaN for malformed text such as "1.2.3"
  return Number.isFinite(value) ? { ok: true, value } : { ok: false };
}
