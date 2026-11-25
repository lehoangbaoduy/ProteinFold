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
export function createFold3D(label: string): Fold3DLike {
  try {
    return new Fold3DView(label);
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

  constructor(label: string) {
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
    this.clearModel();
    const layout = fold3dLayout(coords);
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
      this.add(bead);
    });
    const bondGeo = new CylinderGeometry(0.075, 0.075, 1, 12);
    const bondMat = new MeshStandardMaterial({ color: COLORS.bond, roughness: 0.7 });
    const up = new Vector3(0, 1, 0);
    for (let i = 0; i + 1 < v.length; i++) {
      const a = v.at(i);
      const b = v.at(i + 1);
      if (!a || !b) continue;
      const bond = new Mesh(bondGeo, bondMat);
      bond.position.copy(a).add(b).multiplyScalar(0.5);
      bond.quaternion.copy(new Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()));
      bond.scale.set(1, a.distanceTo(b), 1);
      this.add(bond);
    }
    const dash = new LineDashedMaterial({ color: COLORS.h, dashSize: 0.14, gapSize: 0.1 });
    const isBead = (k: number): boolean => Number.isInteger(k) && k >= 0 && k < v.length;
    for (const [i = -1, j = -1] of contacts) {
      const a = isBead(i) ? v.at(i) : undefined;
      const b = isBead(j) ? v.at(j) : undefined;
      if (!a || !b) continue;
      const line = new Line(new BufferGeometry().setFromPoints([a, b]), dash);
      line.computeLineDistances();
      this.add(line);
    }
    const first = v[0];
    if (first) {
      this.startRing = new Mesh(new TorusGeometry(0.42, 0.04, 10, 40), new MeshStandardMaterial({ color: COLORS.start }));
      this.startRing.position.copy(first);
      this.add(this.startRing);
    }
    if (this.autoFrame) this.frame();
    this.render();
  }

  resetView(): void {
    if (this.disposed) return;
    this.autoFrame = true;
    this.frame();
    this.render();
  }

  snapshot(): string | null {
    if (this.disposed || this.layout === null) return null;
    this.render(); // the drawing buffer is only valid right after a render
    return this.renderer.domElement.toDataURL("image/png");
  }

  /** Free GPU memory and the WebGL context itself (browsers allow only ~16 at once). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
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
