// @vitest-environment happy-dom
// Fold animation (spec PFOLD-DOM-026): beads move from the fold on screen to the new one, contacts
// are hidden while moving, then the new H-H contacts flash in. Driven by an injected animator so
// every frame can be checked.
import { describe, expect, it, vi } from "vitest";

import { createFold2DView, fold2dLabel, fold2dModel, renderFold2D } from "./fold2d";
import { ease, lerpPoints, MORPH_MS, newContacts, type Animator } from "./foldmotion";

type P = number[];
const SEQ = "HPPH";
// two folds of HPPH: a U shape with one H-H contact (0,3), and a straight-ish chain without it
const U: P[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const U_CONTACTS: P[] = [[0, 3]];
const L: P[] = [[0, 0], [1, 0], [2, 0], [2, 1]];

/** An animator the test drives by hand: frame(t) calls the last started animation. */
function manual(): { animate: Animator; frame(t: number): void; started: number[]; cancelled: number } {
  const state = { onFrame: null as ((t: number) => void) | null, started: [] as number[], cancelled: 0 };
  return {
    animate: (ms, onFrame) => {
      state.started.push(ms);
      state.onFrame = onFrame;
      return () => {
        state.cancelled += 1;
        state.onFrame = null;
      };
    },
    frame: (t) => state.onFrame?.(t),
    get started() {
      return state.started;
    },
    get cancelled() {
      return state.cancelled;
    },
  };
}

const beads = (host: Element): number[][] =>
  [...host.querySelectorAll(".pf-beads circle")].map((c) => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]);
const markup = (node: Node | null | undefined): string => (node ? new XMLSerializer().serializeToString(node) : "");
const staticSvg = (coords: P[], contacts: P[]): string =>
  markup(renderFold2D(fold2dModel(coords, contacts, SEQ), fold2dLabel(SEQ.length, contacts.length)));

describe("motion helpers", () => {
  it("eases from 0 to 1 without overshoot", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    const samples = Array.from({ length: 11 }, (_, i) => ease(i / 10));
    expect(samples).toEqual([...samples].sort((a, b) => a - b));
    expect(Math.max(...samples)).toBeLessThanOrEqual(1);
  });

  it("interpolates bead positions, and jumps when the chains differ in length", () => {
    expect(lerpPoints(U, L, 0.5)).toEqual([[0, 0], [1, 0], [1.5, 0.5], [1, 1]]);
    expect(lerpPoints(U, L, 1)).toEqual(L);
    expect(lerpPoints(U.slice(0, 3), L, 0.5)).toEqual(L);
  });

  it("finds the contacts that are new, in either orientation", () => {
    expect(newContacts([[0, 3]], [[3, 0], [1, 4]])).toEqual([1]);
    expect(newContacts([], [[0, 3]])).toEqual([0]);
  });
});

describe("animated 2D fold view", () => {
  it("draws the first fold at once, exactly like the static renderer", () => {
    const m = manual();
    const view = createFold2DView({ animate: m.animate, motion: () => true });
    view.setFold(U, U_CONTACTS, SEQ, fold2dLabel(4, 1));
    expect(m.started).toEqual([]);
    expect(markup(view.element.querySelector("svg"))).toBe(staticSvg(U, U_CONTACTS));
  });

  it("moves the beads, hides contacts while moving, then flashes only the new contacts", () => {
    const m = manual();
    const view = createFold2DView({ animate: m.animate, motion: () => true });
    view.setFold(L, [], SEQ, fold2dLabel(4, 0));
    view.setFold(U, U_CONTACTS, SEQ, fold2dLabel(4, 1));
    expect(m.started).toEqual([MORPH_MS]);
    m.frame(0);
    expect(beads(view.element)).toEqual(L.map(([x = 0, y = 0]) => [x, 0 - y]));
    m.frame(0.5);
    const mid = lerpPoints(L, U, ease(0.5)).map(([x = 0, y = 0]) => [x, -y]);
    beads(view.element).forEach((b, i) => {
      expect(b[0]).toBeCloseTo(mid.at(i)?.[0] ?? NaN, 6);
      expect(b[1]).toBeCloseTo(mid.at(i)?.[1] ?? NaN, 6);
    });
    expect(view.element.querySelectorAll(".pf-contacts line")).toHaveLength(0);
    m.frame(1);
    expect(view.element.querySelectorAll(".pf-contacts line.pf-contact-new")).toHaveLength(1);
    const final = markup(view.element.querySelector("svg")).replace(' class="pf-contact-new"', "");
    expect(final).toBe(staticSvg(U, U_CONTACTS));
  });

  it("starts a new animation from the positions on screen", () => {
    const m = manual();
    const view = createFold2DView({ animate: m.animate, motion: () => true });
    view.setFold(L, [], SEQ, "a");
    view.setFold(U, U_CONTACTS, SEQ, "b");
    m.frame(0.5);
    const onScreen = beads(view.element);
    view.setFold(L, [], SEQ, "c");
    expect(m.cancelled).toBe(1);
    m.frame(0);
    expect(beads(view.element)).toEqual(onScreen);
  });

  it("does not animate with reduced motion or a different chain length, and stops on dispose", () => {
    const m = manual();
    const still = createFold2DView({ animate: m.animate, motion: () => false });
    still.setFold(L, [], SEQ, "a");
    still.setFold(U, U_CONTACTS, SEQ, fold2dLabel(4, 1));
    expect(m.started).toEqual([]);
    expect(markup(still.element.querySelector("svg"))).toBe(staticSvg(U, U_CONTACTS)); // no flash either

    const moving = createFold2DView({ animate: m.animate, motion: () => true });
    moving.setFold(L, [], SEQ, "a");
    moving.setFold([[0, 0], [1, 0], [1, 1]], [], "HPH", "b");
    expect(m.started).toEqual([]);

    moving.setFold([[0, 0], [1, 0], [2, 0]], [], "HPH", "c");
    expect(m.started).toEqual([MORPH_MS]);
    moving.dispose();
    expect(m.cancelled).toBe(1);
  });
});

describe("repeated updates with the same fold", () => {
  it("neither restarts a running animation nor animates when the fold did not change", () => {
    const m = manual();
    const view = createFold2DView({ animate: m.animate, motion: () => true });
    view.setFold(L, [], SEQ, "a");
    view.setFold(U, U_CONTACTS, SEQ, "b");
    m.frame(0.5);
    view.setFold(U, U_CONTACTS, SEQ, "b"); // a progress frame with the same best fold
    expect(m.started).toEqual([MORPH_MS]);
    expect(m.cancelled).toBe(0);
    m.frame(1);
    view.setFold(U, U_CONTACTS, SEQ, "b");
    expect(m.started).toEqual([MORPH_MS]);
    expect(view.element.querySelectorAll(".pf-contacts line")).toHaveLength(1); // contacts stay visible
  });
});

describe("review run 54: flash lifetime, export and dispose", () => {
  it("clears the flash after its pulse, so re-inserting the drawing cannot replay it", () => {
    vi.useFakeTimers();
    try {
      const m = manual();
      const view = createFold2DView({ animate: m.animate, motion: () => true });
      view.setFold(L, [], SEQ, "a");
      view.setFold(U, U_CONTACTS, SEQ, fold2dLabel(4, 1));
      m.frame(1);
      expect(view.element.querySelectorAll(".pf-contact-new")).toHaveLength(1);
      vi.advanceTimersByTime(1100);
      expect(view.element.querySelectorAll(".pf-contact-new")).toHaveLength(0);
      expect(markup(view.element.querySelector("svg"))).toBe(staticSvg(U, U_CONTACTS));
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles a running animation to the final static drawing (for export)", () => {
    const m = manual();
    const view = createFold2DView({ animate: m.animate, motion: () => true });
    view.setFold(L, [], SEQ, "a");
    view.setFold(U, U_CONTACTS, SEQ, fold2dLabel(4, 1));
    m.frame(0.4);
    view.settle();
    expect(m.cancelled).toBe(1);
    expect(markup(view.element.querySelector("svg"))).toBe(staticSvg(U, U_CONTACTS));
  });

  it("ignores folds after dispose", () => {
    const m = manual();
    const view = createFold2DView({ animate: m.animate, motion: () => true });
    view.setFold(L, [], SEQ, "a");
    view.dispose();
    view.setFold(U, U_CONTACTS, SEQ, "b");
    expect(m.started).toEqual([]);
    expect(view.element.querySelectorAll(".pf-contacts line")).toHaveLength(0);
  });
});
