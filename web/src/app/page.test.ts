// @vitest-environment happy-dom
// The Live solver page (design handoff README; PFOLD-DOM-015), mounted against a fake worker
// pool and the REAL shipped data files. Checks the states of README §State management.
import { beforeEach, describe, expect, it } from "vitest";

import benchmarksJson from "../../public/data/benchmarks.json";
import defaultsJson from "../../public/data/defaults.json";
import { parseBenchmarks, parseDefaults, type Benchmark, type Defaults } from "../solver/options";
import type { PoolEvent, QueuedJob } from "../worker/pool";
import type { Frame, RunResultData } from "../worker/protocol";
import { mountPage, type PoolLike } from "./page";

const defaults = parseDefaults(defaultsJson) as Defaults;
const benchmarks = parseBenchmarks(benchmarksJson) as Benchmark[];
const S1_1 = "HPHPPHHPHPPHPHHPPHPH";

class FakePool implements PoolLike {
  runs: QueuedJob[][] = [];
  cancels = 0;
  warmups = 0;
  constructor(readonly emit: (e: PoolEvent) => void) {}
  warmup(): void {
    this.warmups++;
  }
  run(jobs: readonly QueuedJob[]): void {
    this.runs.push([...jobs]);
    for (const j of jobs) this.emit({ kind: "started", id: j.id });
  }
  cancel(): void {
    this.cancels++;
  }
}

let pool: FakePool;
let root: HTMLElement;
let copied: string[];
let downloads: string[];
let clock = 0;

function mount(query = "") {
  root = document.createElement("div");
  document.body.replaceChildren(root);
  copied = [];
  downloads = [];
  mountPage(root, {
    defaults,
    benchmarks,
    createPool: (emit) => (pool = new FakePool(emit)),
    query,
    now: () => clock,
    copyText: (t) => {
      copied.push(t);
      return Promise.resolve();
    },
    download: (name) => {
      downloads.push(name);
    },
  });
}

const $ = (sel: string): HTMLElement => {
  const node = root.querySelector<HTMLElement>(sel);
  if (!node) throw new Error(`missing ${sel}`);
  return node;
};
const text = (sel: string): string => $(sel).textContent.replace(/\s+/g, " ").trim();
const type = (value: string) => {
  const ta = $("#pf-sequence") as HTMLTextAreaElement;
  ta.value = value;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
};

const frame = (evals: number, energy: number): Frame => ({
  iter: 1, evals, budget: 5000, best_energy: energy, best_moves: "F".repeat(18), current_best_moves: "F".repeat(18),
  diversity: 0.5, matrix: [[0.2, 0.3, 0.5]], best_coords: Array.from({ length: 20 }, (_, i): [number, number, number] => [i, 0, 0]),
  best_contacts: [],
});
const result = (energy: number | null): RunResultData => ({
  algorithm: "GA", sequence: S1_1, dim: 2, seed: 12345, params: {}, best_moves: energy === null ? null : "F".repeat(18),
  best_energy: energy, evaluations: 5000, evals_to_best: energy === null ? null : 900, runtime_s: 1.2,
  history: energy === null ? [[0, null]] : [[0, null], [900, energy]], cancelled: false, target_reached: false, stats: {},
  coords: energy === null ? null : Array.from({ length: 20 }, (_, i): [number, number, number] => [i, 0, 0]),
  contacts: [], valid: energy !== null, n_contacts: energy === null ? null : -energy,
});

describe("Live solver page", () => {
  beforeEach(() => {
    clock = 0;
    mount();
  });

  it("starts empty, warms the runtime up and shows its loading stages", () => {
    expect(pool.warmups).toBe(1);
    expect(text("h1")).toBe("Live solver");
    expect(text(".pf-empty h2")).toBe("Nothing to race yet");
    expect(text(".pf-run-hint")).toBe("Run becomes available when the solver has loaded.");
    expect(($(".pf-run") as HTMLButtonElement).disabled).toBe(true);
    pool.emit({ kind: "loading", stage: "Loading numpy" });
    expect(text(".pf-loading-title")).toBe("Loading numpy");
    expect([...root.querySelectorAll(".pf-stage")].map((s) => s.className)).toEqual([
      "pf-stage pf-stage-done",
      "pf-stage pf-stage-current",
      "pf-stage pf-stage-pending",
    ]);
    pool.emit({ kind: "ready" });
    expect(root.querySelector(".pf-loading")).toBeNull();
    expect(text(".pf-run-hint")).toBe("Enter a sequence to run.");
  });

  it("caps the textarea at the raw-input limit (defence in depth)", () => {
    expect($("#pf-sequence").getAttribute("maxlength")).toBe("10000");
  });

  it("validates input live, follows presets and shows waiting panels", () => {
    pool.emit({ kind: "ready" });
    type("HPX");
    expect($("#pf-sequence").getAttribute("aria-invalid")).toBe("true");
    expect(text("[role=alert].pf-seq-error")).toBe("The sequence may contain only H and P.");
    expect(text(".pf-seq-stats")).toBe("3 characters");
    expect(text(".pf-run-hint")).toBe("Fix the sequence to run.");
    type(S1_1.toLowerCase());
    expect(text(".pf-seq-stats")).toBe("n = 20 · 10 H · 10 P");
    expect(($("#pf-preset") as HTMLSelectElement).value).toBe("S1-1");
    expect(root.querySelectorAll(".pf-residue")).toHaveLength(20);
    expect(root.querySelectorAll(".pf-waiting")).toHaveLength(8);
    expect(text(".pf-race-summary")).toBe("S1-1 · n = 20 · Standard · 5,000 evaluations per run");
    expect(text(".pf-run-hint")).toMatch(/^8 runs side by side · ≈ \d+ s$/);
    expect(($(".pf-run") as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables Run when no algorithm is selected", () => {
    pool.emit({ kind: "ready" });
    type(S1_1);
    for (const b of root.querySelectorAll<HTMLButtonElement>(".pf-alg[aria-pressed=true]")) b.click(); // every algorithm starts on (D56)
    expect(text(".pf-run-hint")).toBe("Choose at least one algorithm.");
    expect(($(".pf-run") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an Advanced parameter error inline and in the hint", () => {
    pool.emit({ kind: "ready" });
    type(S1_1);
    const field = $("#pf-param-GA-pop_size") as HTMLInputElement;
    field.value = "5000";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(text(".pf-run-hint")).toBe("Parameter pop_size for GA is too large.");
    expect($(".pf-run-hint").classList.contains("pf-error")).toBe(true);
    expect(root.querySelector(".pf-reset-params")).not.toBeNull();
  });

  it("runs, updates panels live, finishes with tables, and handles no fold and errors", () => {
    pool.emit({ kind: "ready" });
    type(S1_1);
    $(".pf-run").click();
    expect(pool.runs[0]?.map((j) => j.id)).toEqual(["GA-2d", "ACO-2d", "PSO-2d", "GWO-2d", "GA-3d", "ACO-3d", "PSO-3d", "GWO-3d"]);
    expect(pool.runs[0]?.[0]?.job).toMatchObject({ sequence: S1_1, dim: 2, seed: 12345, budget: 5000, target: -9 });
    expect(root.querySelectorAll(".pf-panel")).toHaveLength(8);
    expect(text(".pf-run-hint")).toBe("8 of 8 runs still searching.");
    expect(root.querySelector(".pf-cancel")).not.toBeNull();
    expect(text(".pf-honesty")).toBe("A single run is one random sample. The paper's conclusions rest on 30 runs per algorithm.");

    clock = 400;
    pool.emit({ kind: "frame", id: "GA-2d", frame: frame(1000, -6) });
    expect(text("#panel-GA-2d .pf-energy-value")).toBe("−6");
    expect(text("#panel-GA-2d .pf-progress-text")).toBe("1,000 / 5,000 evaluations 0.4 s");
    expect(root.querySelector("#panel-GA-2d .pf-fold2d")).not.toBeNull();

    pool.emit({ kind: "done", id: "GA-2d", result: result(-9) });
    pool.emit({ kind: "done", id: "ACO-2d", result: result(null) });
    pool.emit({ kind: "error", id: "PSO-2d", message: "Parameter w for PSO is too large." });
    for (const id of ["GWO-2d", "GA-3d", "ACO-3d", "PSO-3d", "GWO-3d"]) pool.emit({ kind: "done", id, result: { ...result(-7), dim: 3 } });

    expect(text("#panel-GA-2d .pf-pill")).toBe("Finished");
    expect(text("#panel-ACO-2d .pf-energy-value")).toBe("NA");
    expect(text("#panel-ACO-2d .pf-nofold h3")).toBe("No valid fold found");
    expect(text("#panel-PSO-2d .pf-error-body")).toContain("Parameter w for PSO is too large.");
    expect(text(".pf-race-progress")).toBe("All 8 runs stopped");
    expect(root.querySelectorAll(".pf-compare table")).toHaveLength(2);
    expect(text(".pf-compare tr.pf-best th")).toBe("GA");
    expect(text(".pf-footnote")).toBe(
      "Energies are comparable only within one lattice. Seed 12345 for every run; the same seed reproduces the same search.",
    );
    expect(text(".pf-group-2 .pf-badge")).toBe("Reached best known −9");
    expect(($(".pf-export") as HTMLButtonElement).disabled).toBe(false);
  });

  it("cancels running panels and keeps the best fold so far", () => {
    pool.emit({ kind: "ready" });
    type(S1_1);
    $(".pf-run").click();
    pool.emit({ kind: "frame", id: "ACO-2d", frame: frame(2000, -6) });
    $(".pf-cancel").click();
    expect(pool.cancels).toBe(1);
    pool.emit({ kind: "cancelled", id: "ACO-2d", lastFrame: frame(2100, -6) });
    expect(text("#panel-ACO-2d .pf-pill")).toBe("Cancelled");
    expect(text("#panel-ACO-2d .pf-cancel-tag")).toBe("Cancelled · best fold so far");
    expect(text("#panel-ACO-2d .pf-energy-value")).toBe("−6");
  });

  it("shows the runtime-failed strip and retries", () => {
    pool.emit({ kind: "unavailable", message: "Could not load the Python runtime." });
    expect(text(".pf-failed h2")).toBe("The solver could not be loaded");
    expect(text(".pf-run-hint")).toBe("The solver is unavailable.");
    $(".pf-retry").click();
    expect(pool.warmups).toBe(2);
    expect(root.querySelector(".pf-failed")).toBeNull();
  });

  it("copies a share link that reopens the inputs, and reads one on load", async () => {
    pool.emit({ kind: "ready" });
    type(S1_1);
    $(".pf-share").click();
    await Promise.resolve();
    expect(copied[0]).toContain("seq=HPHPPHHPHPPHPHHPPHPH");
    expect(copied[0]).toContain("seed=12345");
    expect(text(".pf-toast")).toBe("Link copied: it reopens these inputs and seed");

    mount("?seq=HPHPH&dims=3&algs=PSO&effort=Quick&seed=7");
    expect(($("#pf-sequence") as HTMLTextAreaElement).value).toBe("HPHPH");
    expect(($("#pf-seed") as HTMLInputElement).value).toBe("7");
    expect($(".pf-alg[data-alg=GA]").getAttribute("aria-pressed")).toBe("false");
    expect($(".pf-seg-lattice [aria-pressed=true]").textContent).toBe("3D");
  });

  it("collapses the inputs to a summary bar in presentation mode", () => {
    pool.emit({ kind: "ready" });
    type(S1_1);
    $(".pf-switch").click();
    expect($(".pf-switch").getAttribute("aria-checked")).toBe("true");
    expect(text(".pf-summary-label")).toBe("Sequence · S1-1 · n = 20");
    expect(text(".pf-summary-options")).toBe("2D + 3D · GA, ACO, PSO, GWO · Standard · seed 12345");
    expect(root.querySelector("#pf-sequence")).toBeNull();
    $(".pf-edit-inputs").click();
    expect(root.querySelector("#pf-sequence")).not.toBeNull();
  });

  it("starts from a quick pick in the empty state", () => {
    pool.emit({ kind: "ready" });
    $(".pf-quick[data-id=S2-1]").click();
    expect(($("#pf-preset") as HTMLSelectElement).value).toBe("S2-1");
  });
});

describe("tabs (review run 40)", () => {
  it("switches sections by hash, sets aria-current and the title, and stops listening on destroy", () => {
    const host = document.createElement("div");
    document.body.replaceChildren(host);
    let built = 0;
    const handle = mountPage(host, {
      defaults,
      benchmarks,
      createPool: (emit) => new FakePool(emit),
      views: {
        results: () => {
          built++;
          return Object.assign(document.createElement("div"), { textContent: "results view" });
        },
        about: () => Object.assign(document.createElement("div"), { textContent: "about view" }),
      },
    });
    location.hash = "#results";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(host.querySelector('.pf-tabs a[aria-current="page"]')?.textContent).toBe("Paper results");
    expect(document.title).toBe("ProteinFold · Paper results");
    expect(host.querySelector(".pf-other")?.textContent).toBe("results view");
    location.hash = "#about";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(document.title).toBe("ProteinFold · About");
    location.hash = "#results";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(built).toBe(1); // built once, kept
    handle.destroy();
    location.hash = "";
    expect(() => window.dispatchEvent(new HashChangeEvent("hashchange"))).not.toThrow();
    expect(document.title).toBe("ProteinFold · Paper results"); // no longer routed after destroy
  });
});

describe("GWO in the live solver (spec PFOLD-DOM-030)", () => {
  it("offers GWO as a fourth algorithm, on by default and no longer labelled live-only (D56)", () => {
    mount();
    pool.emit({ kind: "ready" });
    type(S1_1);
    $(".pf-seg-lattice button").click(); // 2D only
    const gwo = $(".pf-alg[data-alg=GWO]");
    expect(gwo.getAttribute("aria-pressed")).toBe("true");
    expect(gwo.getAttribute("title") ?? "").not.toContain("live solver only");
    expect(gwo.querySelector(".pf-alg-tag")).toBeNull();
    expect(root.textContent).not.toContain("live solver only");
    expect(text(".pf-run-hint")).toMatch(/^4 runs side by side/);
    gwo.click();
    expect(gwo.getAttribute("aria-pressed")).toBe("false");
    expect(text(".pf-run-hint")).toMatch(/^3 runs side by side/);
    // the defaults note names the configurations the shipped defaults really come from
    expect(text(".pf-param-note")).toBe("Defaults from main_2d.toml + gwo_2d.toml, the configurations used for the paper.");
  });

  it("runs GWO from a share link with the tuned settings of the paper", () => {
    mount(`seq=${S1_1}&dims=2&algs=GWO&effort=Quick&seed=7`);
    pool.emit({ kind: "ready" });
    ($(".pf-run") as HTMLButtonElement).click();
    const job = pool.runs.at(0)?.at(0)?.job;
    expect(job?.algorithm).toBe("GWO");
    expect(job?.params).toMatchObject({ pack_size: 20, a0: 2, strategy: "repair" });
  });
});
