// Input-card logic of the Live solver (design handoff README §3 Input card; PFOLD-DOM-015).
// Uses the real shipped data files (no mock data).
import { describe, expect, it } from "vitest";

import benchmarksJson from "../../public/data/benchmarks.json";
import defaultsJson from "../../public/data/defaults.json";
import { overrideError, parseBenchmarks, parseDefaults, type Benchmark, type Defaults } from "../solver/options";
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
} from "./inputs";

const defaults = parseDefaults(defaultsJson) as Defaults;
const benchmarks = parseBenchmarks(benchmarksJson) as Benchmark[];
const S1_1 = "HPHPPHHPHPPHPHHPPHPH";

const base: InputState = {
  sequenceText: S1_1,
  lattice: "Both",
  algorithms: ["GA", "ACO", "PSO"],
  effort: "Standard",
  seed: 12345,
  stopAtBestKnown: true,
  overrides: {},
};

const ctx = (over: Partial<Parameters<typeof runHint>[0]> = {}) => ({
  state: base,
  defaults,
  benchmarks,
  runtime: "ready" as const,
  running: 0,
  total: 0,
  paramError: null,
  ...over,
});

describe("run hint (handoff priority order)", () => {
  it.each([
    ["runtime loading wins", { runtime: "loading" as const, state: { ...base, sequenceText: "" } }, "Run becomes available when the solver has loaded."],
    ["runtime failed", { runtime: "failed" as const }, "The solver is unavailable."],
    ["runs in progress", { running: 2, total: 6 }, "2 of 6 runs still searching."],
    ["empty", { state: { ...base, sequenceText: "  " } }, "Enter a sequence to run."],
    ["invalid", { state: { ...base, sequenceText: "HPX" } }, "Fix the sequence to run."],
    ["no algorithm", { state: { ...base, algorithms: [] } }, "Choose at least one algorithm."],
    ["parameter error", { paramError: "Parameter pop_size for GA is too large." }, "Parameter pop_size for GA is too large."],
    ["ready", {}, "6 runs side by side · ≈ 3 s"],
  ])("%s", (_label, over, hint) => {
    expect(runHint(ctx(over)).text).toBe(hint);
  });

  it.each(["PPPPPP", "PPHPPP", "ppphp"])("notes that %j can only reach energy 0, and still runs (E5)", (seq) => {
    const hint = runHint(ctx({ state: { ...base, sequenceText: seq } }));
    expect(hint.canRun).toBe(true);
    expect(hint.text).toMatch(/ · No H–H contact is possible \(fewer than two H\), so every fold has energy 0\.$/);
  });

  it("adds no note when two H residues can touch", () => {
    expect(runHint(ctx({ state: { ...base, sequenceText: "HPPH" } })).text).not.toContain("No H–H contact");
  });

  it("marks parameter errors red and blocks Run whenever the hint is not the ready line", () => {
    expect(runHint(ctx({ paramError: "x" }))).toEqual({ text: "x", error: true, canRun: false });
    expect(runHint(ctx())).toMatchObject({ error: false, canRun: true });
    expect(runHint(ctx({ state: { ...base, sequenceText: "" } })).canRun).toBe(false);
  });

  it("counts one run per algorithm and lattice", () => {
    expect(runHint(ctx({ state: { ...base, lattice: "2D", algorithms: ["ACO"] } })).text).toBe("1 run side by side · under 1 s");
  });
});

describe("effort and budget", () => {
  it("shows the slowest selected run's estimate with a valid sequence, else the constant", () => {
    // n = 20: every preset is the 5,000-evaluation floor; PSO (slowest, D47) ~ 2.8 s
    expect(effortLabels(base, defaults)).toEqual(["≈ 3 s", "≈ 3 s", "≈ 3 s"]);
    expect(effortLabels({ ...base, sequenceText: "" }, defaults)).toEqual(["c = 2", "c = 5", "c = 12"]);
    // n = 100 Thorough: PSO 120,000 evaluations, measured 341 s on the built page (D47)
    expect(effortLabels({ ...base, sequenceText: "H".repeat(100) }, defaults)[2]).toBe("≈ 6 min");
  });

  it("writes the budget line", () => {
    expect(budgetLine(base, defaults)).toBe("Budget per run: 5,000 evaluations, max(5,000, 5·n²)");
    expect(budgetLine({ ...base, sequenceText: "H".repeat(100), effort: "Thorough" }, defaults)).toBe(
      "Budget per run: 120,000 evaluations, max(5,000, 12·n²)",
    );
    expect(budgetLine({ ...base, sequenceText: "" }, defaults)).toBe("Budget per run: max(5,000, c·n²) evaluations");
  });
});

describe("summaries", () => {
  it("summarises the race and the options", () => {
    expect(raceSummary(S1_1, "Standard", 5000, benchmarks)).toBe("S1-1 · n = 20 · Standard · 5,000 evaluations per run");
    expect(raceSummary("HPHPHH", "Quick", 5000, benchmarks)).toBe("n = 6 · Quick · 5,000 evaluations per run");
    expect(optionsSummary(base)).toBe("2D + 3D · GA, ACO, PSO · Standard · seed 12345");
    expect(optionsSummary({ ...base, lattice: "3D", algorithms: ["PSO"] })).toBe("3D · PSO · Standard · seed 12345");
    expect(presentationLabel(S1_1, benchmarks)).toBe("Sequence · S1-1 · n = 20");
    expect(presentationLabel("HPH", benchmarks)).toBe("Sequence · n = 3");
  });

  it("maps the lattice choice to dims", () => {
    expect(dimsOf("2D")).toEqual([2]);
    expect(dimsOf("3D")).toEqual([3]);
    expect(dimsOf("Both")).toEqual([2, 3]);
  });
});

describe("presets", () => {
  it("selects the benchmark the textarea holds, else the placeholder", () => {
    expect(presetValue(` ${S1_1.toLowerCase()} `, benchmarks)).toBe("S1-1");
    expect(presetValue("HPH", benchmarks)).toBe("");
    expect(presetValue("", benchmarks)).toBe("");
  });

  it("offers the four quick picks of the empty state with their lattice and length", () => {
    expect(quickPicks(benchmarks).map((q) => [q.id, q.detail])).toEqual([
      ["S1-1", "2D · n = 20"],
      ["S1-2", "2D · n = 24"],
      ["S1-3", "2D · n = 25"],
      ["S2-1", "3D · n = 48"],
    ]);
  });
});

describe("Advanced parameter fields", () => {
  it("parses field text by the default's type", () => {
    expect(parseParamText("", null)).toEqual({ ok: true, value: null }); // GA pm: auto
    expect(parseParamText(" 0.05 ", null)).toEqual({ ok: true, value: 0.05 });
    expect(parseParamText("100", 100)).toEqual({ ok: true, value: 100 });
    expect(parseParamText("2.5", 100)).toEqual({ ok: true, value: 2.5 }); // type checked by overrideError
    expect(parseParamText("repair", "penalty")).toEqual({ ok: true, value: "repair" });
    expect(parseParamText("abc", 100)).toEqual({ ok: false });
    expect(parseParamText("", 100)).toEqual({ ok: false });
    expect(parseParamText("1e400", 0.5)).toEqual({ ok: false });
  });

  it("validates a single override exactly like buildJobs", () => {
    expect(overrideError("GA", "pop_size", 5000, defaults)).toBe("Parameter pop_size for GA is too large.");
    expect(overrideError("GA", "pop_size", 2.5, defaults)).toBe("Parameter pop_size for GA has the wrong type.");
    expect(overrideError("GA", "pm", null, defaults)).toBeNull();
    expect(overrideError("PSO", "topology", "ring", defaults)).toBeNull();
    expect(overrideError("ACO", "deposit", "x", defaults)).toBe("Parameter deposit for ACO must be one of iteration_best, global_best, both.");
    expect(overrideError("GA", "evil", 1, defaults)).toBe("Unknown parameter evil for GA.");
  });
});
