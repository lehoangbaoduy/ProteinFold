// 3D fold view (design handoff README §3D fold; PFOLD-DOM-014). three.js ball-and-stick model:
// lattice (x, y, z) -> three (x, z, -y) so lattice z is up, centred on the centroid; H spheres
// larger and coloured, P smaller and light; dashed H-H contacts; a start torus at bead 0.
// Rotate/zoom with OrbitControls, render on demand, re-frame after every rebuild until the
// user first drags; "Reset view" re-frames and turns auto-framing back on.

import {
  AmbientLight,
  BufferGeometry,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  Line,
  LineDashedMaterial,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { el, icon } from "./dom";
import { ease, lerpPoints, MORPH_MS, motionAllowed, newContacts, rafAnimator, type Animator, type MotionOptions } from "./foldmotion";

const FLASH_MS = 900; // new H-H contacts pulse three times after the beads arrive

type Point = readonly number[];
export type Vec3 = [number, number, number];

export interface Fold3DLayout {
  positions: Vec3[];
  radius: number;
  camera: Vec3;
}

const round = (v: number): number => Math.round(v * 1e9) / 1e9;

export function fold3dLayout(coords: readonly Point[]): Fold3DLayout {
  const n = Math.max(1, coords.length);
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const [x = 0, y = 0, z = 0] of coords) {
    cx += x / n;
    cy += y / n;
    cz += z / n;
  }
  const positions = coords.map(([x = 0, y = 0, z = 0]): Vec3 => [round(x - cx), round(z - cz), round(-(y - cy))]);
  const farthest = Math.max(0, ...positions.map(([x, y, z]) => Math.hypot(x, y, z)));
  const radius = Math.max(2, farthest);
  return { positions, radius, camera: [round(1.5 * radius), round(1.1 * radius), round(2.1 * radius)] };
}

const COLORS = { h: 0xb5306a, p: 0xd5d8dd, bond: 0x3a4048, start: 0x1a1d21 };

/** What the page needs from a 3D view; the fallback has the same shape. */
export interface Fold3DLike {
  readonly element: HTMLElement;
  setLabel(label: string): void;
  setFold(coords: readonly Point[], contacts: readonly Point[], sequence: string): void;
  resetView(): void;
  dispose(): void;
  /** PNG data URL of the current view, for the export menu (null when there is no view). */
  snapshot(): string | null;
}

/** The three.js view, or a plain message when WebGL is unavailable (blocked, old GPU, headless). */
export function createFold3D(label: string, options: MotionOptions = {}): Fold3DLike {
  try {
    return new Fold3DView(label, options);
  } catch {
    const element = el("div", { class: "pf-fold3d pf-fold3d-unavailable", role: "note" }, [
      "3D view unavailable in this browser (WebGL is off). The energy, contacts and move string below are still exact.",
    ]);
    return {
      element,
      setLabel: () => undefined,
      setFold: () => undefined,
      resetView: () => undefined,
      dispose: () => undefined,
      snapshot: () => null,
    };
  }
}

export class Fold3DView implements Fold3DLike {
  readonly element: HTMLElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 1, 0.1, 1000);
  private readonly controls: OrbitControls;
  private readonly model: Object3D[] = [];
  private startRing: Mesh | null = null;
  private autoFrame = true;
  private disposed = false;
  private layout: Fold3DLayout | null = null;
  private readonly resize: ResizeObserver;
  // animation state (spec PFOLD-DOM-026)
  private readonly animate: Animator;
  private readonly motion: () => boolean;
  private cancelMotion: (() => void) | null = null;
  private shown: Vec3[] | null = null; // bead positions on screen (layout space)
  private shownSequence = "";
  private shownContacts: readonly Point[] = [];
  private targetKey = "";
  private beads: Mesh[] = [];
  private bonds: Mesh[] = [];
  private contactLines: Line[] = [];

  constructor(label: string, options: MotionOptions = {}) {
    this.animate = options.animate ?? rafAnimator;
    this.motion = options.motion ?? motionAllowed;
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const canvas = this.renderer.domElement;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", label);
    const reset = el("button", { type: "button", class: "pf-btn-reset" }, [icon("arrow-counter-clockwise"), "Reset view"]);
    reset.addEventListener("click", () => {
      this.resetView();
    });
    const overlay = el("div", { class: "pf-fold3d-overlay" }, [el("span", { class: "pf-fold3d-hint" }, ["Drag to rotate · scroll to zoom"]), reset]);
    this.element = el("div", { class: "pf-fold3d" }, [canvas, overlay]);

    this.scene.add(new HemisphereLight(0xffffff, 0xd8d4cc, 1.6));
    const sun = new DirectionalLight(0xffffff, 1.4);
    sun.position.set(5, 8, 6);
    this.scene.add(sun, new AmbientLight(0xffffff, 0.1));

    canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault(); // let three.js restore the context
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.render();
    });

    this.controls = new OrbitControls(this.camera, canvas);
    canvas.style.touchAction = "pan-y"; // one-finger vertical swipes still scroll the page
    this.controls.addEventListener("change", () => {
      this.render();
    });
    this.controls.addEventListener("start", () => {
      this.autoFrame = false;
    });
    this.resize = new ResizeObserver(() => {
      this.fitSize();
    });
    this.resize.observe(this.element);
  }

  setLabel(label: string): void {
    this.renderer.domElement.setAttribute("aria-label", label);
  }

  setFold(coords: readonly Point[], contacts: readonly Point[], sequence: string): void {
    if (this.disposed) return;
    const key = `${sequence}|${JSON.stringify(coords)}|${JSON.stringify(contacts)}`;
    if (key === this.targetKey) return; // same fold (progress updates repeat it): keep the view
    this.targetKey = key;
    this.stopMotion();
    const layout = fold3dLayout(coords);
    const from = this.shown;
    const sameChain = from !== null && from.length === layout.positions.length && sequence === this.shownSequence;
    const animated = sameChain && this.motion();
    const fresh = new Set(animated ? newContacts(this.shownContacts, contacts) : []);
    this.shownSequence = sequence;
    this.shownContacts = contacts;
    this.build(layout, contacts, sequence, fresh);
    if (this.autoFrame) this.frame();
    if (!animated) {
      this.shown = layout.positions;
      this.render();
      return;
    }
    const target = layout.positions;
    this.place(from); // start where the beads are on screen, even if something renders before frame 0
    this.setContactsVisible(false); // contacts appear once the beads have arrived
    let phase = 0; // bumped when the morph ends, so a synchronous animator cannot overwrite the flash handle
    const morph = this.animate(MORPH_MS, (t) => {
      const now = t >= 1 ? target : (lerpPoints(from, target, ease(t)) as Vec3[]);
      this.shown = now;
      this.place(now);
      if (t >= 1) {
        phase += 1;
        this.setContactsVisible(true);
        this.cancelMotion = fresh.size > 0 ? this.animate(FLASH_MS, (u) => {
          this.flash(u);
        }) : null;
      }
      this.render();
    });
    if (phase === 0) this.cancelMotion = morph;
  }

  /** Jump to the end of any animation (e.g. before a snapshot for export). */
  private settle(): void {
    if (this.cancelMotion === null || this.layout === null) return;
    this.stopMotion();
    this.shown = this.layout.positions;
    this.place(this.layout.positions);
    this.setContactsVisible(true);
    this.flash(1);
  }

  /** Build every mesh for a fold at its final positions; `fresh` contacts get their own material. */
  private build(layout: Fold3DLayout, contacts: readonly Point[], sequence: string, fresh: ReadonlySet<number>): void {
    this.clearModel();
    this.layout = layout;
    const v = layout.positions.map(([x, y, z]) => new Vector3(x, y, z));
    const sphereH = new SphereGeometry(0.3, 24, 16);
    const sphereP = new SphereGeometry(0.22, 20, 14);
    const matH = new MeshStandardMaterial({ color: COLORS.h, roughness: 0.45 });
    const matP = new MeshStandardMaterial({ color: COLORS.p, roughness: 0.6 });
    v.forEach((pos, i) => {
      const isH = sequence.charAt(i) === "H";
      const bead = new Mesh(isH ? sphereH : sphereP, isH ? matH : matP);
      bead.position.copy(pos);
      this.beads.push(bead);
      this.add(bead);
    });
    const bondGeo = new CylinderGeometry(0.075, 0.075, 1, 12);
    const bondMat = new MeshStandardMaterial({ color: COLORS.bond, roughness: 0.7 });
    for (let i = 0; i + 1 < v.length; i++) {
      const bond = new Mesh(bondGeo, bondMat);
      this.bonds.push(bond);
      this.add(bond);
    }
    const dash = new LineDashedMaterial({ color: COLORS.h, dashSize: 0.14, gapSize: 0.1 });
    const flashing = new LineDashedMaterial({ color: COLORS.h, dashSize: 0.14, gapSize: 0.1, transparent: true });
    const isBead = (k: number): boolean => Number.isInteger(k) && k >= 0 && k < v.length;
    contacts.forEach(([i = -1, j = -1], index) => {
      const a = isBead(i) ? v.at(i) : undefined;
      const b = isBead(j) ? v.at(j) : undefined;
      if (!a || !b) return;
      const line = new Line(new BufferGeometry().setFromPoints([a, b]), fresh.has(index) ? flashing : dash);
      line.computeLineDistances();
      this.contactLines.push(line);
      this.add(line);
    });
    if (v.length > 0) {
      this.startRing = new Mesh(new TorusGeometry(0.42, 0.04, 10, 40), new MeshStandardMaterial({ color: COLORS.start }));
      this.add(this.startRing);
    }
    this.place(layout.positions);
  }

  /** Move beads, bonds and the start ring to `positions` (one per bead). */
  private place(positions: readonly Vec3[]): void {
    const up = new Vector3(0, 1, 0);
    const at = (i: number): Vector3 | null => {
      const p = positions.at(i);
      return p ? new Vector3(p[0], p[1], p[2]) : null;
    };
    this.beads.forEach((bead, i) => {
      const p = at(i);
      if (p) bead.position.copy(p);
    });
    this.bonds.forEach((bond, i) => {
      const a = at(i);
      const b = at(i + 1);
      if (!a || !b) return;
      const length = a.distanceTo(b);
      bond.position.copy(a).add(b).multiplyScalar(0.5);
      if (length > 1e-9) bond.quaternion.copy(new Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()));
      bond.scale.set(1, Math.max(length, 1e-6), 1);
    });
    const first = at(0);
    if (first && this.startRing) this.startRing.position.copy(first);
  }

  private setContactsVisible(visible: boolean): void {
    for (const line of this.contactLines) line.visible = visible;
  }

  /** u in [0, 1]: three pulses of the new contacts' opacity, ending fully visible. */
  private flash(u: number): void {
    const opacity = u >= 1 ? 1 : 0.25 + 0.75 * Math.abs(Math.cos(3 * Math.PI * u));
    for (const line of this.contactLines) {
      const m = line.material as LineDashedMaterial;
      if (m.transparent) m.opacity = opacity;
    }
    this.render();
  }

  private stopMotion(): void {
    this.cancelMotion?.();
    this.cancelMotion = null;
  }

  resetView(): void {
    if (this.disposed) return;
    this.autoFrame = true;
    this.frame();
    this.render();
  }

  snapshot(): string | null {
    if (this.disposed || this.layout === null) return null;
    this.settle(); // never export a half-moved fold
    this.render(); // the drawing buffer is only valid right after a render
    return this.renderer.domElement.toDataURL("image/png");
  }

  /** Free GPU memory and the WebGL context itself (browsers allow only ~16 at once). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopMotion();
    this.resize.disconnect();
    this.clearModel();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private add(obj: Object3D): void {
    this.model.push(obj);
    this.scene.add(obj);
  }

  private clearModel(): void {
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    for (const obj of this.model) {
      this.scene.remove(obj);
      if (obj instanceof Mesh || obj instanceof Line) {
        geometries.add(obj.geometry as BufferGeometry);
        materials.add(obj.material as Material);
      }
    }
    geometries.forEach((g) => {
      g.dispose();
    });
    materials.forEach((m) => {
      m.dispose();
    });
    this.model.length = 0;
    this.startRing = null;
    this.beads = [];
    this.bonds = [];
    this.contactLines = [];
  }

  private frame(): void {
    const [x, y, z] = this.layout?.camera ?? fold3dLayout([]).camera;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  private fitSize(): void {
    const { clientWidth: w, clientHeight: h } = this.element;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.element.classList.toggle("pf-narrow", w < 340);
    this.render();
  }

  private render(): void {
    if (this.disposed) return;
    if (this.startRing) this.startRing.quaternion.copy(this.camera.quaternion); // face the camera
    this.renderer.render(this.scene, this.camera);
  }
}
