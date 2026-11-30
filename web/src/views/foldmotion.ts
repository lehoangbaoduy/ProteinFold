// Fold animation helpers (spec PFOLD-DOM-026): when a better fold arrives, the beads glide from
// the fold on screen to the new one, then the H-H contacts that are new flash in. Shared by the
// 2D (SVG) and 3D (three.js) views. Honours prefers-reduced-motion.

type Point = readonly number[];

export const MORPH_MS = 500;

/** Cubic ease-in-out: 0 -> 0, 1 -> 1, monotone, no overshoot. */
export function ease(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Positions between two folds of the same chain; a different length jumps to `to`. */
export function lerpPoints(from: readonly Point[], to: readonly Point[], t: number): number[][] {
  if (from.length !== to.length) return to.map((p) => [...p]);
  return to.map((b, i) => {
    const a = from.at(i) ?? b;
    return b.map((v, k) => {
      const start = a.at(k) ?? v;
      return start + (v - start) * t;
    });
  });
}

const pairKey = (p: Point): string => {
  const i = p.at(0) ?? -1;
  const j = p.at(1) ?? -1;
  return i < j ? `${String(i)}-${String(j)}` : `${String(j)}-${String(i)}`;
};

/** Indices (into `next`) of the contacts that `prev` did not have, in either orientation. */
export function newContacts(prev: readonly Point[], next: readonly Point[]): number[] {
  const seen = new Set(prev.map(pairKey));
  return next.flatMap((c, i) => (seen.has(pairKey(c)) ? [] : [i]));
}

/** Runs `onFrame(t)` for t from 0 to 1 over `ms`; the last call is exactly t = 1. Returns a cancel. */
export type Animator = (ms: number, onFrame: (t: number) => void) => () => void;

export const MORPH_MS_FLASH = 900; // CSS pulse of new contacts (app.css pf-contact-flash)

export const rafAnimator: Animator = (ms, onFrame) => {
  if (typeof requestAnimationFrame !== "function" || !(ms > 0)) {
    onFrame(1);
    return () => undefined;
  }
  let handle = 0;
  let first: number | null = null;
  const step = (now: number): void => {
    first ??= now;
    const t = Math.min(1, (now - first) / ms);
    onFrame(t);
    if (t < 1) handle = requestAnimationFrame(step);
  };
  handle = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(handle);
  };
};

/** False when the visitor asked the system for reduced motion. */
export function motionAllowed(): boolean {
  return !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

export interface MotionOptions {
  animate?: Animator;
  motion?: () => boolean;
}
