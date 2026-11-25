// @vitest-environment happy-dom
// Paper-results tab and About (PFOLD-DOM-016). Uses the REAL exported files from
// web/public/data (hpfold_tools.export_web) and the Python-generated decoder fixture.
import { describe, expect, it } from "vitest";

import decodeCases from "../../../tests/fixtures/web_decode_cases.json";
import experimentsJson from "../../public/data/experiments.json";
import summaryJson from "../../public/data/summary.json";
import trace from "../../public/data/traces/main_2d/S1-1_GA_best_s19.json";
import indexJson from "../../public/data/traces/main_2d/index.json";
import { renderAbout } from "../about/about";
import { contacts, decode, energy } from "./geometry";
import { pairRows, parseIndex, parseSummary, parseTrace, replayState, summaryRows } from "./results";

describe("geometry (TypeScript port of hp_model)", () => {
  it("decodes, finds contacts and scores exactly like Python on the shared fixture", () => {
    for (const c of decodeCases.cases) {
      const coords = decode(c.moves).slice(0, c.sequence.length);
      expect(coords).toEqual(c.coords);
      if (c.contacts === null) {
        expect(energy(c.sequence, coords)).toBeNull();
      } else {
        expect(contacts(c.sequence, coords)).toEqual(c.contacts);
        expect(energy(c.sequence, coords)).toBe(c.energy);
      }
    }
  });

  it("rejects unknown moves", () => {
    expect(() => decode("FX")).toThrow(/move/);
  });
});

describe("dashboard models from summary.json", () => {
  const summary = parseSummary(summaryJson);

  it("parses the shipped summary and rejects malformed input", () => {
    expect(summary).not.toBeNull();
    expect(parseSummary({ experiments: { main_2d: { summary: [{ variant: "GA" }], pairwise: [] } } })).toBeNull();
    expect(parseSummary(null)).toBeNull();
  });

  it("builds one summary row per algorithm for a sequence, marking the best mean", () => {
    const rows = summaryRows(summary, "main_2d", "S1-1");
    expect(rows.map((r) => r.algorithm)).toEqual(["GA", "ACO", "PSO"]);
    const aco = rows.find((r) => r.algorithm === "ACO");
    expect(aco).toMatchObject({ best: "−9", median: "−9", worst: "−8", success: "28 / 30", isBestMean: true });
    expect(aco?.mean).toBe("−8.93 ± 0.25");
    expect(rows.filter((r) => r.isBestMean)).toHaveLength(1);
  });

  it("writes NA for missing evaluations-to-best (no successful run)", () => {
    const rows = summaryRows(summary, "main_2d", "S1-10");
    expect(rows.every((r) => r.evalsToBest === "NA")).toBe(true);
  });

  it("states pairwise results with the Holm-corrected p and the better algorithm", () => {
    const rows = pairRows(summary, "main_2d", "S1-10");
    const gaPso = rows.find((r) => r.pair === "GA vs PSO");
    expect(gaPso).toMatchObject({ p: "< 0.01", a12: "1.00", verdict: "GA better" });
    const gaAco = rows.find((r) => r.pair === "GA vs ACO");
    expect(gaAco?.verdict).toBe("No significant difference");
  });
});

describe("replay of a recorded run", () => {
  const index = parseIndex(indexJson);
  const run = parseTrace(trace);

  it("parses the trace index and a trace file", () => {
    expect(index?.find((t) => t.seq_id === "S1-1" && t.algorithm === "GA" && t.kind === "best")?.file).toBe(
      "traces/main_2d/S1-1_GA_best_s19.json",
    );
    expect(run?.meta.best_energy).toBe(-9);
    expect(parseTrace({ meta: {}, frames: [] })).toBeNull();
  });

  it("derives the fold, energy and convergence up to a frame", () => {
    if (!run) throw new Error("trace");
    const first = replayState(run, 0);
    const last = replayState(run, run.frames.length - 1);
    expect(last.energy).toBe(-9);
    expect(last.fold?.coords).toHaveLength(20);
    expect(energy(run.meta.sequence, last.fold?.coords ?? [])).toBe(-9);
    expect(first.points.length).toBeLessThanOrEqual(last.points.length);
    expect(last.points.at(-1)?.[1]).toBe(-9);
    expect(last.progress).toBe(1);
    expect(() => replayState(run, run.frames.length)).toThrow(RangeError);
  });

  it("lists the recorded experiments", () => {
    expect(experimentsJson.experiments.map((e) => e.name)).toEqual(["main_2d", "ext_3d"]);
  });
});

describe("About", () => {
  it("explains search not training, the algorithms, fairness and the stated deviations", () => {
    const node = renderAbout();
    const text = node.textContent;
    expect(text).toContain("search, not training");
    for (const word of ["genetic algorithm", "ant colony", "particle swarm", "pull moves", "30 seeds", "same number of"]) {
      expect(text.toLowerCase()).toContain(word);
    }
    expect(text).toContain("Shmygelska");
    expect(node.querySelectorAll("a[href^='https://']").length).toBeGreaterThan(0);
    expect(/\b(trained model|prediction|AI model)\b/i.test(text.replace("search, not training", ""))).toBe(false);
  });
});

describe("range plot", () => {
  it("lists algorithms in the same order as the summary table", async () => {
    const { rangePlot } = await import("./view");
    const node = rangePlot(parseSummary(summaryJson), "main_2d", "S1-1", -9);
    expect([...node.querySelectorAll(".pf-range-label")].map((t) => t.textContent)).toEqual(["GA", "ACO", "PSO"]);
  });
});
