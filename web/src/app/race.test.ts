// Race state (PFOLD-DOM-014): a pure reducer over SolverPool events, plus the view texts of the
// design handoff (README §Race panel, §The race, §Comparison table).
import { describe, expect, it } from "vitest";

import benchmarksJson from "../../public/data/benchmarks.json";
import { parseBenchmarks, type Benchmark } from "../solver/options";
import type { Frame, RunResultData } from "../worker/protocol";
import { allStopped, applyEvent, comparisonRows, groupView, panelView, raceProgress, runningCount, startRace, type RaceMeta } from "./race";

const benchmarks = parseBenchmarks(benchmarksJson) as Benchmark[];
const S1_1 = benchmarks.find((b) => b.id === "S1-1") as Benchmark;
const SEQ = S1_1.sequence;

const meta = (over: Partial<RaceMeta> = {}): RaceMeta => ({
  sequence: SEQ,
  n: SEQ.length,
  effort: "Standard",
  budget: 5000,
  seed: 12345,
  dims: [2, 3],
  algorithms: ["GA", "ACO", "PSO"],
  benchmarks,
  ...over,
});

const coords = (n: number) => Array.from({ length: n }, (_, i): [number, number, number] => [i, 0, 0]);

const frame = (evals: number, energy: number | null): Frame => ({
  iter: Math.floor(evals / 100),
  evals,
  budget: 5000,
  best_energy: energy,
  best_moves: energy === null ? null : "F".repeat(SEQ.length - 2),
  current_best_moves: "F".repeat(SEQ.length - 2),
  diversity: 0.5,
  matrix: [[0.2, 0.3, 0.5]],
  best_coords: energy === null ? null : coords(SEQ.length),
  best_contacts: energy === null ? [] : [[0, 3]],
});

const result = (energy: number | null, over: Partial<RunResultData> = {}): RunResultData => ({
  algorithm: "GA",
  sequence: SEQ,
  dim: 2,
  seed: 12345,
  params: {},
  best_moves: energy === null ? null : "F".repeat(SEQ.length - 2),
  best_energy: energy,
  evaluations: 5000,
  evals_to_best: energy === null ? null : 1200,
  runtime_s: 2.94,
  history: energy === null ? [[0, null]] : [[0, null], [100, -2], [1200, energy]],
  cancelled: false,
  target_reached: false,
  stats: {},
  coords: energy === null ? null : coords(SEQ.length),
  contacts: energy === null ? [] : Array.from({ length: -energy }, (_, i): [number, number] => [0, i + 3]),
  valid: energy !== null,
  n_contacts: energy === null ? null : -energy,
  ...over,
});

const jobs = () =>
  ["GA-2d", "ACO-2d", "PSO-2d", "GA-3d", "ACO-3d", "PSO-3d"].map((id) => ({ id }));

describe("race reducer", () => {
  it("starts one running panel per job in lattice then algorithm order", () => {
    const s = startRace(meta(), jobs(), 0);
    expect(s.panels.map((p) => [p.id, p.algorithm, p.dim, p.status])).toEqual([
      ["GA-2d", "GA", 2, "running"],
      ["ACO-2d", "ACO", 2, "running"],
      ["PSO-2d", "PSO", 2, "running"],
      ["GA-3d", "GA", 3, "running"],
      ["ACO-3d", "ACO", 3, "running"],
      ["PSO-3d", "PSO", 3, "running"],
    ]);
    expect(raceProgress(s)).toBe("0 of 6 runs finished");
    expect(runningCount(s)).toBe(6);
  });

  it("keeps the last frame and accumulates convergence points only on improvement", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "started", id: "GA-2d" }, 0);
    s = applyEvent(s, { kind: "frame", id: "GA-2d", frame: frame(100, null) }, 100);
    s = applyEvent(s, { kind: "frame", id: "GA-2d", frame: frame(200, -2) }, 200);
    s = applyEvent(s, { kind: "frame", id: "GA-2d", frame: frame(300, -2) }, 300);
    s = applyEvent(s, { kind: "frame", id: "GA-2d", frame: frame(400, -4) }, 400);
    const p = s.panels[0];
    expect(p?.frame?.evals).toBe(400);
    expect(p?.points).toEqual([[200, -2], [400, -4]]);
  });

  it("is immutable: applying an event returns a new state", () => {
    const s0 = startRace(meta(), jobs(), 0);
    const s1 = applyEvent(s0, { kind: "frame", id: "GA-2d", frame: frame(100, -1) }, 10);
    expect(s0.panels[0]?.frame).toBeNull();
    expect(s1.panels[0]?.frame).not.toBeNull();
  });

  it("finishes with the result history, or as no valid fold (NA, never 0)", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-9) }, 3000);
    s = applyEvent(s, { kind: "done", id: "ACO-2d", result: result(null) }, 3000);
    expect(s.panels[0]?.status).toBe("finished");
    expect(s.panels[0]?.points).toEqual([[100, -2], [1200, -9]]);
    expect(s.panels[1]?.status).toBe("nofold");
    const v = panelView(s, "ACO-2d", 3000);
    expect(v.energyText).toBe("NA");
    expect(v.contactsText).toBe("No valid fold found");
    expect(v.showNoFold).toBe(true);
    expect(v.noFoldText).toBe(
      "The search used all 5,000 evaluations without finding a self-avoiding fold. The energy is reported as NA, not 0.",
    );
    expect(v.badge).toEqual({ kind: "na", text: "NA · best known −9" });
    expect(raceProgress(s)).toBe("2 of 6 runs finished");
  });

  it("cancels running panels, keeping their last frame; finished panels are unaffected", () => {
    let s = startRace(meta({ dims: [2], algorithms: ["GA", "ACO"] }), [{ id: "GA-2d" }, { id: "ACO-2d" }], 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-9) }, 1000);
    s = applyEvent(s, { kind: "frame", id: "ACO-2d", frame: frame(2000, -6) }, 2000);
    s = applyEvent(s, { kind: "cancelled", id: "ACO-2d", lastFrame: frame(2100, -6) }, 2100);
    expect(s.panels.map((p) => p.status)).toEqual(["finished", "cancelled"]);
    const v = panelView(s, "ACO-2d", 5000);
    expect(v.statusLabel).toBe("Cancelled");
    expect(v.energyText).toBe("−6");
    expect(v.showCancelledTag).toBe(true);
    expect(v.progress.elapsedText).toBe("Stopped at 2.1 s");
    expect(v.stopNote).toBe("Cancelled: the best fold so far is kept.");
    expect(v.progress.text).toBe("2,100 / 5,000 evaluations");
    expect(allStopped(s)).toBe(true);
    expect(raceProgress(s)).toBe("All 2 runs stopped");
  });

  it("shows a job error with plain text and no charts", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "error", id: "PSO-3d", message: "Parameter w for PSO is too large." }, 50);
    const v = panelView(s, "PSO-3d", 100);
    expect(v.statusLabel).toBe("Error");
    expect(v.energyText).toBe("—");
    expect(v.contactsText).toBe("No result");
    expect(v.showError).toBe(true);
    expect(v.errorText).toBe("Parameter w for PSO is too large.");
    expect(v.showCharts).toBe(false);
    expect(v.showMetrics).toBe(false);
    expect(v.badge).toBeNull();
  });
});

describe("panel view", () => {
  it("derives every text of a finished 2D benchmark panel", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-9, { evaluations: 3022, target_reached: true }) }, 3000);
    const v = panelView(s, "GA-2d", 3000);
    expect(v.statusLabel).toBe("Finished");
    expect(v.latticeLabel).toBe("2D square");
    expect(v.energyText).toBe("−9");
    expect(v.contactsText).toBe("9 H–H contacts");
    expect(v.badge).toEqual({ kind: "reached", text: "Reached best known −9" });
    expect(v.progress).toEqual({ fraction: 3022 / 5000, text: "3,022 / 5,000 evaluations", elapsedText: "Done in 2.9 s", done: true });
    expect(v.stopNote).toBe("Stopped early: the best known energy was reached.");
    expect(v.heatTitle).toBe("Population move frequency");
    expect(v.metrics).toEqual([
      { k: "Energy E", v: "−9" },
      { k: "H–H contacts", v: "9" },
      { k: "Valid", v: "Yes" },
      { k: "Evaluations used", v: "3,022" },
      { k: "Evaluations to best", v: "1,200" },
      { k: "Runtime", v: "2.9 s" },
      { k: "Seed", v: "12345" },
    ]);
    expect(v.moves).toBe("F".repeat(18));
    expect(v.chart).toEqual({ points: [[100, -2], [1200, -9]], now: 3022, budget: 5000, bestKnown: -9 });
  });

  it("gives gap and better badges, and a no-reference note on the other lattice", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "frame", id: "ACO-2d", frame: frame(500, -6) }, 500);
    s = applyEvent(s, { kind: "frame", id: "PSO-2d", frame: frame(500, -10) }, 500);
    s = applyEvent(s, { kind: "frame", id: "GA-3d", frame: frame(500, -7) }, 500);
    expect(panelView(s, "ACO-2d", 600).badge).toEqual({ kind: "gap", text: "Gap 3 from best known −9" });
    expect(panelView(s, "PSO-2d", 600).badge).toEqual({ kind: "better", text: "Better than best known −9" });
    const v3 = panelView(s, "GA-3d", 600);
    expect(v3.badge).toBeNull();
    expect(v3.noRefText).toBe("No 3D reference for S1-1");
    expect(v3.latticeLabel).toBe("3D cubic");
    expect(v3.progress.elapsedText).toBe("0.6 s");
  });

  it("uses the series heatmap captions", () => {
    const s = startRace(meta(), jobs(), 0);
    expect(panelView(s, "ACO-2d", 0).heatTitle).toBe("Pheromone (normalised)");
    expect(panelView(s, "PSO-2d", 0).heatTitle).toBe("Move probabilities");
  });
});

describe("lattice groups and the comparison table", () => {
  it("summarises each lattice with the best badge and the reference note", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-8) }, 100);
    s = applyEvent(s, { kind: "frame", id: "ACO-2d", frame: frame(500, -9) }, 100);
    const g2 = groupView(s, 2);
    expect(g2.title).toBe("2D square lattice");
    expect(g2.progressText).toBe("1 of 3 finished");
    expect(g2.badge).toEqual({ kind: "reached", text: "Reached best known −9" });
    expect(g2.refNote).toBe("S1-1 · best known −9 · Thachuk et al. 2007");
    const g3 = groupView(s, 3);
    expect(g3.title).toBe("3D cubic lattice");
    expect(g3.badge).toBeNull();
    expect(g3.refNote).toBe("S1-1 is a 2D benchmark, so there is no 3D reference energy.");
    const other = startRace(meta({ sequence: "HPHPHH", n: 6 }), jobs(), 0);
    expect(groupView(other, 2).refNote).toBe("Not a benchmark sequence, so there is no reference energy.");
    expect(groupView(other, 2).subtitle).toBe("3 runs");
  });

  it("marks the lowest valid energy as the best row, with NA and error rows", () => {
    let s = startRace(meta({ dims: [2] }), jobs().slice(0, 3), 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-8) }, 100);
    s = applyEvent(s, { kind: "done", id: "ACO-2d", result: result(-9) }, 100);
    s = applyEvent(s, { kind: "error", id: "PSO-2d", message: "The solver stopped unexpectedly." }, 100);
    const rows = comparisonRows(s, 2);
    expect(rows.map((r) => [r.algorithm, r.energyText, r.isBest, r.statusLabel])).toEqual([
      ["GA", "−8", false, "Finished"],
      ["ACO", "−9", true, "Finished"],
      ["PSO", "—", false, "Error"],
    ]);
    expect(rows[2]).toMatchObject({ valid: "—", evalsUsed: "—", evalsToBest: "—", moves: "—" });
    expect(rows[0]).toMatchObject({ contacts: "8", valid: "Yes", evalsUsed: "5,000", evalsToBest: "1,200", runtime: "2.9 s" });
  });
});

describe("review run 38: reducer edge cases", () => {
  it("lets the first terminal event win and ignores late started/frame events", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-9) }, 1000);
    const after = applyEvent(applyEvent(applyEvent(s, { kind: "error", id: "GA-2d", message: "x" }, 2000), { kind: "done", id: "GA-2d", result: result(-3) }, 3000), { kind: "started", id: "GA-2d" }, 4000);
    expect(after.panels[0]).toEqual(s.panels[0]);
    expect(applyEvent(s, { kind: "frame", id: "GA-2d", frame: frame(10, -1) }, 5000).panels[0]).toEqual(s.panels[0]);
  });

  it("ignores events for unknown ids", () => {
    const s = startRace(meta(), jobs(), 0);
    expect(applyEvent(s, { kind: "done", id: "XX-2d", result: result(-1) }, 1).panels).toEqual(s.panels);
  });

  it("describes a queued job cancelled before it started", () => {
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "cancelled", id: "PSO-3d", lastFrame: null }, 4000);
    const v = panelView(s, "PSO-3d", 9000);
    expect(v.statusLabel).toBe("Cancelled");
    expect(v.progress.elapsedText).toBe("Not started");
    expect(v.stopNote).toBe("Cancelled before it started.");
    expect(v.contactsText).toBe("No valid fold found");
    expect(v.energyText).toBe("NA");
  });

  it("keeps only improvements of a long history (one point per iteration upstream)", () => {
    const history: [number, number | null][] = [[0, null]];
    for (let i = 1; i <= 200_000; i++) history.push([i, i < 100_000 ? -5 : -7]);
    let s = startRace(meta(), jobs(), 0);
    s = applyEvent(s, { kind: "done", id: "GA-2d", result: result(-7, { history }) }, 1);
    expect(s.panels[0]?.points).toEqual([[1, -5], [100_000, -7]]);
  });

  it("reports an error run's time as failed, and the comparison runtime as a dash", () => {
    let s = startRace(meta({ dims: [2] }), jobs().slice(0, 3), 0);
    s = applyEvent(s, { kind: "error", id: "PSO-2d", message: "boom" }, 1500);
    expect(panelView(s, "PSO-2d", 2000).progress.elapsedText).toBe("Failed after 1.5 s");
    expect(comparisonRows(s, 2).find((r) => r.algorithm === "PSO")?.runtime).toBe("—");
  });

  it("treats empty coordinates as no fold and guards a zero budget", () => {
    let s = startRace(meta({ budget: 0 }), jobs(), 0);
    s = applyEvent(s, { kind: "frame", id: "GA-2d", frame: { ...frame(0, -1), best_coords: [] } }, 1);
    const v = panelView(s, "GA-2d", 2);
    expect(v.fold).toBeNull();
    expect(Number.isFinite(v.progress.fraction)).toBe(true);
  });
});
