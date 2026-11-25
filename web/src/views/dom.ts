// Minimal DOM builders (PFOLD-DOM-014). Text always goes in as text nodes, never as markup, and
// event-handler attributes are refused (listeners are attached with addEventListener), so no
// user or worker data can reach an HTML parser (CONST-SEC-005).

export type Attrs = Record<string, string | number | boolean | null | undefined>;
export type Child = Node | string | null | undefined | false;

export const SVG_NS = "http://www.w3.org/2000/svg";

function setAttrs(node: Element, attrs: Attrs): void {
  for (const [key, value] of Object.entries(attrs)) {
    if (/^on/i.test(key)) throw new Error(`event-handler attribute "${key}" is not allowed; use addEventListener`);
    if (value === null || value === undefined || value === false) continue;
    node.setAttribute(key, value === true ? "" : String(value));
  }
}

export function append(node: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, children: readonly Child[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  setAttrs(node, attrs);
  append(node, children);
  return node;
}

export function svgEl(tag: string, attrs: Attrs = {}, children: readonly Child[] = []): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  setAttrs(node, attrs);
  append(node, children);
  return node;
}

/** A Phosphor icon (self-hosted icon font); decorative, so hidden from assistive technology. */
export function icon(name: string, weight: "regular" | "fill" = "regular"): HTMLElement {
  return el("i", { class: `${weight === "fill" ? "ph-fill" : "ph"} ph-${name}`, "aria-hidden": "true" });
}
