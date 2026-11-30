// 2D fold drawing (design handoff README §2D fold; PFOLD-DOM-014). SVG in lattice units with
// y pointing up; H-H contacts dashed under the chain; H beads filled and larger, P hollow (colour
// is never the only signal); bead 0 marked with a ring and "start". Used live and for export.

import { el, svgEl } from "./dom";
import { ease, lerpPoints, MORPH_MS, MORPH_MS_FLASH, motionAllowed, newContacts, rafAnimator, type MotionOptions } from "./foldmotion";

type Point = readonly number[];

export interface Fold2DModel {
  viewBox: [number, number, number, number];
  gridX: number[];
  gridY: number[];
  beads: { x: number; y: number; h: boolean }[];
  contacts: [number, number, number, number][];
  start: { x: number; y: number };
  labelSize: number;
}

const PAD = 0.3;
const H_RADIUS = 0.3;
const P_RADIUS = 0.24;

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export function fold2dModel(coords: readonly Point[], contacts: readonly Point[], sequence: string): Fold2DModel {
  const beads = coords.map(([x = 0, y = 0], i) => ({ x, y: -y, h: sequence.charAt(i) === "H" }));
  const xs = beads.length > 0 ? beads.map((b) => b.x) : [0];
  const ys = beads.length > 0 ? beads.map((b) => b.y) : [0];
  const isBead = (k: number): boolean => Number.isInteger(k) && k >= 0 && k < beads.length;
  const minX = Math.min(...xs) - 1;
  const maxX = Math.max(...xs) + 1;
  const minY = Math.min(...ys) - 1;
  const maxY = Math.max(...ys) + 1;
  const width = maxX - minX + 2 * PAD;
  const height = maxY - minY + 2 * PAD;
  const first = beads[0] ?? { x: 0, y: 0 };
  return {
    viewBox: [minX - PAD, minY - PAD, width, height],
    // integer lattice lines only, also while beads are between sites during an animation
    gridX: range(Math.ceil(minX), Math.floor(maxX)),
    gridY: range(Math.ceil(minY), Math.floor(maxY)),
    beads,
    contacts: contacts
      .filter(([i = -1, j = -1]) => isBead(i) && isBead(j))
      .map(([i = 0, j = 0]) => {
        const a = beads.at(i) ?? first;
        const b = beads.at(j) ?? first;
        return [a.x, a.y, b.x, b.y];
      }),
    start: { x: first.x, y: first.y },
    labelSize: Math.max(0.36, Math.max(width, height) * 0.045),
  };
}

export function fold2dLabel(n: number, contacts: number): string {
  return `2D fold of ${String(n)} residues with ${String(contacts)} H–H contact${contacts === 1 ? "" : "s"}`;
}

const r3 = (v: number): string => String(Math.round(v * 1000) / 1000);

/** `fresh`: indices of contacts that just formed; they get the flash class (spec PFOLD-DOM-026). */
export function renderFold2D(model: Fold2DModel, label: string, fresh: ReadonlySet<number> = new Set()): SVGSVGElement {
  const [x0, y0, w, h] = model.viewBox;
  const svg = svgEl("svg", {
    class: "pf-fold2d",
    viewBox: `${r3(x0)} ${r3(y0)} ${r3(w)} ${r3(h)}`,
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    "aria-label": label,
  }) as SVGSVGElement;

  const grid = svgEl("g", { class: "pf-grid" });
  for (const x of model.gridX) grid.appendChild(svgEl("line", { x1: x, y1: y0, x2: x, y2: y0 + h, "vector-effect": "non-scaling-stroke" }));
  for (const y of model.gridY) grid.appendChild(svgEl("line", { x1: x0, y1: y, x2: x0 + w, y2: y, "vector-effect": "non-scaling-stroke" }));

  const contacts = svgEl("g", { class: "pf-contacts" });
  model.contacts.forEach(([ax, ay, bx, by], i) => {
    contacts.appendChild(svgEl("line", { x1: ax, y1: ay, x2: bx, y2: by, "vector-effect": "non-scaling-stroke", class: fresh.has(i) ? "pf-contact-new" : null }));
  });

  const chain = svgEl("polyline", {
    class: "pf-chain",
    points: model.beads.map((b) => `${String(b.x)},${String(b.y)}`).join(" "),
    "vector-effect": "non-scaling-stroke",
  });

  const start = svgEl("g", { class: "pf-start" }, [
    svgEl("circle", { cx: model.start.x, cy: model.start.y, r: 0.52, "vector-effect": "non-scaling-stroke" }),
    svgEl("text", { x: r3(model.start.x - 0.45), y: r3(model.start.y - 0.62), "font-size": r3(model.labelSize) }, ["start"]),
  ]);

  const beads = svgEl("g", { class: "pf-beads" });
  for (const b of model.beads) {
    beads.appendChild(
      svgEl("circle", {
        class: b.h ? "pf-bead-h" : "pf-bead-p",
        cx: b.x,
        cy: b.y,
        r: b.h ? H_RADIUS : P_RADIUS,
        "vector-effect": "non-scaling-stroke",
      }),
    );
  }

  svg.append(grid, contacts, chain, start, beads);
  return svg;
}

/** A 2D fold that animates between folds: beads glide to the new fold, then new contacts flash. */
export interface Fold2DView {
  readonly element: HTMLElement;
  setFold(coords: readonly Point[], contacts: readonly Point[], sequence: string, label: string): void;
  /** Jump to the end of any animation and flash (e.g. before exporting the picture). */
  settle(): void;
  dispose(): void;
}

export function createFold2DView(options: MotionOptions = {}): Fold2DView {
  const animate = options.animate ?? rafAnimator;
  const motion = options.motion ?? motionAllowed;
  const element = el("div", { class: "pf-fold2d-host" });
  let shown: number[][] | null = null; // bead positions on screen, lattice units
  let shownContacts: readonly Point[] = [];
  let shownSequence = "";
  let targetKey = ""; // the fold last asked for: progress updates repeat it many times
  let cancel: (() => void) | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let final: (() => void) | null = null; // draws the current target without motion
  const draw = (coords: readonly Point[], contacts: readonly Point[], sequence: string, label: string, fresh?: ReadonlySet<number>): void => {
    element.replaceChildren(renderFold2D(fold2dModel(coords, contacts, sequence), label, fresh));
  };
  // The flash class must not outlive its pulse: re-inserting the element (panels re-render) would
  // replay the CSS animation on an old fold. Cleared on animationend, or by a timer if detached.
  const clearFlash = (): void => {
    if (flashTimer !== null) clearTimeout(flashTimer);
    flashTimer = null;
    for (const line of element.querySelectorAll(".pf-contact-new")) {
      line.classList.remove("pf-contact-new");
      if (line.classList.length === 0) line.removeAttribute("class"); // identical to the static drawing again
    }
  };
  element.addEventListener("animationend", clearFlash);
  const stop = (): void => {
    cancel?.();
    cancel = null;
  };
  return {
    element,
    setFold(coords, contacts, sequence, label) {
      if (disposed) return;
      const key = `${sequence}|${JSON.stringify(coords)}|${JSON.stringify(contacts)}|${label}`;
      if (key === targetKey) return; // same fold: keep the drawing, or let its animation finish
      targetKey = key;
      stop();
      clearFlash();
      const from = shown;
      const before = shownContacts;
      const target = coords.map((p) => [...p]);
      const sameChain = from !== null && from.length === target.length && sequence === shownSequence;
      shownContacts = contacts;
      shownSequence = sequence;
      final = () => {
        shown = target;
        draw(target, contacts, sequence, label);
      };
      if (!sameChain || !motion()) {
        shown = target;
        draw(target, contacts, sequence, label);
        return;
      }
      const fresh = new Set(newContacts(before, contacts));
      cancel = animate(MORPH_MS, (t) => {
        if (t >= 1) {
          shown = target;
          cancel = null;
          draw(target, contacts, sequence, label, fresh);
          if (fresh.size > 0) flashTimer = setTimeout(clearFlash, MORPH_MS_FLASH + 100);
          return;
        }
        shown = lerpPoints(from, target, ease(t));
        draw(shown, [], sequence, label); // contacts appear once the beads have arrived
      });
    },
    settle: () => {
      if (cancel === null && flashTimer === null) return;
      stop();
      clearFlash();
      final?.();
    },
    dispose: () => {
      stop();
      clearFlash();
      disposed = true;
    },
  };
}
