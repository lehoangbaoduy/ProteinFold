// @vitest-environment happy-dom
// Renderers from the design handoff (README §2D fold, §Convergence chart, §Heatmap, §3D fold).
// PFOLD-DOM-014. All DOM is built with createElement(NS) and textContent, never innerHTML.
import { describe, expect, it } from "vitest";

import { convergenceModel, renderConvergence } from "./convergence";
import { el, svgEl } from "./dom";
import { fold2dLabel, fold2dModel, renderFold2D } from "./fold2d";
import { fold3dLayout } from "./fold3d";
import { heatmapModel, renderHeatmap } from "./heatmap";

// S1-1's example fold from the brief: GA, 2D, E = -9 (moves LFLLRRLFLLRLRRLLFL)
const SEQ = "HPHPPHHPHPPHPHHPPHPH";
const square: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];

describe("dom helpers", () => {
  it("set attributes and text safely and refuse event-handler attributes", () => {
    const p = el("p", { class: "x", "data-k": "1" }, ["<b>not markup</b>"]);
    expect(p.textContent).toBe("<b>not markup</b>");
    expect(p.children).toHaveLength(0);
    expect(p.getAttribute("class")).toBe("x");
    expect(() => el("div", { onclick: "alert(1)" })).toThrow(/event/);
    expect(() => svgEl("svg", { onload: "x" })).toThrow(/event/);
    expect(svgEl("circle", { r: 1 }).namespaceURI).toBe("http://www.w3.org/2000/svg");
  });
});

describe("fold2d", () => {
  it("lays out the fold in lattice units with y pointing up", () => {
    const m = fold2dModel(square, [[0, 3]], "HPPH");
    // box = beads +-1 unit + 0.3 padding; y is negated
    expect(m.viewBox).toEqual([-1.3, -2.3, 3.6, 3.6]);
    expect(m.beads).toEqual([
      { x: 0, y: -0, h: true },
      { x: 1, y: -0, h: false },
      { x: 1, y: -1, h: false },
      { x: 0, y: -1, h: true },
    ]);
    expect(m.contacts).toEqual([[0, -0, 0, -1]]);
    expect(m.start).toEqual({ x: 0, y: -0 });
    expect(m.gridX).toEqual([-1, 0, 1, 2]);
    expect(m.gridY).toEqual([-2, -1, 0, 1]);
  });

  it("draws contacts under the chain, H beads larger and filled, and a labelled start ring", () => {
    const svg = renderFold2D(fold2dModel(square, [[0, 3]], "HPPH"), fold2dLabel(4, 1));
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("2D fold of 4 residues with 1 H–H contact");
    expect(svg.getAttribute("viewBox")).toBe("-1.3 -2.3 3.6 3.6");
    const order = [...svg.children].map((c) => c.getAttribute("class"));
    expect(order.indexOf("pf-contacts")).toBeLessThan(order.indexOf("pf-chain"));
    expect(order.indexOf("pf-chain")).toBeLessThan(order.indexOf("pf-beads"));
    const beads = [...svg.querySelectorAll(".pf-beads circle")];
    expect(beads.map((b) => b.getAttribute("r"))).toEqual(["0.3", "0.24", "0.24", "0.3"]);
    expect(beads.map((b) => b.getAttribute("class"))).toEqual(["pf-bead-h", "pf-bead-p", "pf-bead-p", "pf-bead-h"]);
    expect(svg.querySelector(".pf-start text")?.textContent).toBe("start");
    expect(svg.querySelectorAll(".pf-contacts line")).toHaveLength(1);
    expect(svg.querySelector(".pf-chain")?.getAttribute("points")).toBe("0,0 1,0 1,-1 0,-1");
  });

  it("labels plural contacts", () => {
    expect(fold2dLabel(SEQ.length, 9)).toBe("2D fold of 20 residues with 9 H–H contacts");
  });
});

describe("convergence", () => {
  it("puts 0 at the top, extends the step line to now, and draws the best-known reference", () => {
    const m = convergenceModel({ points: [[100, -2], [1200, -9]], now: 3000, budget: 5000, bestKnown: -9 });
    expect(m.yLo).toBe(-10); // min(-2, -9, -9) - 1
    expect(m.yTicks.map((t) => t.label)).toEqual(["0", "−3", "−6", "−9"]);
    expect(m.yTicks[0]?.y).toBe(10);
    expect(m.xTicks.map((t) => t.label)).toEqual(["0", "2.5k", "5k evals"]);
    // X: 40 + evals / budget * 254 ; Y: 10 + E / yLo * 130
    expect(m.path).toBe("M 45.1 36.0 H 101.0 V 127.0 H 192.4");
    expect(m.end).toEqual({ x: 192.4, y: 127 });
    expect(m.ref).toEqual({ y: 127, label: "best known −9" });
    expect(m.empty).toBe(false);
  });

  it("is empty before the first valid fold", () => {
    const m = convergenceModel({ points: [], now: 100, budget: 5000, bestKnown: null });
    expect(m.empty).toBe(true);
    expect(m.path).toBeNull();
    expect(m.yLo).toBe(-3);
  });

  it("renders the labels as HTML overlays and the empty message", () => {
    const node = renderConvergence(convergenceModel({ points: [[100, -2]], now: 900, budget: 5000, bestKnown: null }), "#0072B2");
    expect(node.querySelector("svg path.pf-series")?.getAttribute("stroke")).toBe("#0072B2");
    expect([...node.querySelectorAll(".pf-conv-label")].map((l) => l.textContent)).toContain("5k evals");
    const empty = renderConvergence(convergenceModel({ points: [], now: 0, budget: 5000, bestKnown: null }), "#0072B2");
    expect(empty.textContent).toContain("No valid fold yet");
  });
});

describe("heatmap", () => {
  it("maps rows to chain positions and columns to the lattice's moves", () => {
    const m = heatmapModel([[1, 0, 0], [0.25, 0.5, 0.25]], 2);
    expect(m.columns).toEqual(["F", "L", "R"]);
    expect(m.rowLabels).toEqual(["1", "2"]);
    expect(m.cells).toContainEqual({ row: 1, col: 1, value: 0.5 });
    expect(heatmapModel([[0.2, 0.2, 0.2, 0.2, 0.2]], 3).columns).toEqual(["F", "L", "R", "U", "D"]);
  });

  it("renders one rect per cell with opacity = value and a summary label", () => {
    const node = renderHeatmap(heatmapModel([[1, 0, 0], [0.25, 0.5, 0.25]], 2), "#D55E00", "Pheromone (normalised)");
    const rects = [...node.querySelectorAll("rect.pf-heat-cell")];
    expect(rects).toHaveLength(6);
    expect(rects.map((r) => r.getAttribute("fill-opacity"))).toContain("0.5");
    expect(node.querySelector("[role=img]")?.getAttribute("aria-label")).toBe(
      "Pheromone (normalised): 2 chain positions by 3 moves, values from 0 to 1",
    );
  });
});

describe("fold3d layout", () => {
  it("centres the chain, maps lattice (x, y, z) to three (x, z, -y) and frames it", () => {
    const l = fold3dLayout([[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]]);
    // centroid (0.75, 0.5, 0.25)
    expect(l.positions[0]).toEqual([-0.75, -0.25, 0.5]);
    expect(l.positions[3]).toEqual([0.25, 0.75, -0.5]);
    expect(l.radius).toBe(2); // max(2, farthest bead distance)
    expect(l.camera).toEqual([3, 2.2, 4.2]);
  });
});

describe("review run 38: renderer edge cases", () => {
  it("handles a 200,000-point history without spreading it into Math.min", () => {
    const points: [number, number][] = Array.from({ length: 200_000 }, (_, i) => [i, -1 - (i % 3)]);
    expect(() => convergenceModel({ points, now: 200_000, budget: 200_000, bestKnown: null })).not.toThrow();
  });

  it("gives the convergence chart a text alternative and hides the raw labels", () => {
    const node = renderConvergence(convergenceModel({ points: [[100, -2], [1200, -7]], now: 3000, budget: 5000, bestKnown: -9 }), "#0072B2");
    expect(node.getAttribute("role")).toBe("img");
    expect(node.getAttribute("aria-label")).toBe("Best energy vs evaluations: best −7 at 1,200 evaluations; best known −9");
    for (const l of node.querySelectorAll(".pf-conv-label")) expect(l.getAttribute("aria-hidden")).toBe("true");
  });

  it("skips contacts whose indices are not beads, and survives empty coordinates", () => {
    const m = fold2dModel(square, [[0, 99], [0, -1], [1.5, 2], [0, 3]], "HPPH");
    expect(m.contacts).toEqual([[0, -0, 0, -1]]);
    const empty = fold2dModel([], [], "");
    expect(empty.viewBox.every(Number.isFinite)).toBe(true);
  });

  it("draws non-finite heatmap values as 0 and lays cells out on the grid", () => {
    const m = heatmapModel([[Number.NaN, 1, 0]], 2);
    expect(m.cells[0]?.value).toBe(0);
    const node = renderHeatmap(heatmapModel([[1, 0, 0], [0, 1, 0]], 2), "#000", "t");
    const second = [...node.querySelectorAll("rect.pf-heat-cell")][4];
    expect([second?.getAttribute("x"), second?.getAttribute("y"), second?.getAttribute("height")]).toEqual(["20", "75", "75"]);
  });

  it("refuses inline style, srcdoc and unsafe URLs", () => {
    expect(() => el("div", { style: "color:red" })).toThrow(/style/);
    expect(() => el("iframe", { srcdoc: "<p>x</p>" })).toThrow(/srcdoc/);
    expect(() => el("a", { href: ["javascript", "alert(1)"].join(":") })).toThrow(/URL/);
    expect(() => svgEl("image", { "xlink:href": "data:text/html,x" })).toThrow(/URL/);
    expect(el("a", { href: "https://doi.org/10.1186/1471-2105-8-342" }).getAttribute("href")).toBe("https://doi.org/10.1186/1471-2105-8-342");
    expect(el("a", { href: "#about" }).getAttribute("href")).toBe("#about");
    expect(el("a", { href: "blob:http://localhost/abc" }).getAttribute("href")).toBe("blob:http://localhost/abc");
  });

  it("falls back to a message when WebGL is unavailable", async () => {
    const { createFold3D } = await import("./fold3d");
    const view = createFold3D("3D fold");
    expect(view.element.textContent).toContain("3D view unavailable");
    expect(() => {
      view.setFold(square, [], "HPPH");
      view.dispose();
    }).not.toThrow();
  });
});

describe("security review run 39", () => {
  it("strips control characters before checking a URL scheme", () => {
    expect(() => el("a", { href: "java\nscript:alert(1)" })).toThrow(/URL/);
    expect(() => el("a", { href: "java\tscript:alert(1)" })).toThrow(/URL/);
    expect(() => el("a", { href: " \u0000javascript:alert(1)" })).toThrow(/URL/);
  });
});
