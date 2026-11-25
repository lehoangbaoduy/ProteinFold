// Minimal DOM builders (PFOLD-DOM-014). Text always goes in as text nodes, never as markup, and
// event-handler attributes are refused (listeners are attached with addEventListener), so no
// user or worker data can reach an HTML parser (CONST-SEC-005).

export type Attrs = Record<string, string | number | boolean | null | undefined>;
export type Child = Node | string | null | undefined | false;

export const SVG_NS = "http://www.w3.org/2000/svg";

const URL_ATTRS = new Set(["href", "xlink:href", "src", "action", "formaction", "poster", "data"]);
const SAFE_SCHEMES = new Set(["https:", "http:", "blob:"]);

/** Relative URLs and https/http/blob links only: no javascript:, data: or other schemes. */
function isSafeUrl(value: string): boolean {
  // browsers drop ASCII control characters and spaces inside a scheme ("java\nscript:"),
  // so remove them before reading it
  let cleaned = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) cleaned += value.charAt(i);
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned);
  return scheme === null || SAFE_SCHEMES.has(`${(scheme[1] ?? "").toLowerCase()}:`);
}

function setAttrs(node: Element, attrs: Attrs): void {
  for (const [key, value] of Object.entries(attrs)) {
    const name = key.toLowerCase();
    if (name.startsWith("on")) throw new Error(`event-handler attribute "${key}" is not allowed; use addEventListener`);
    if (name === "style") throw new Error('inline "style" is not allowed (CSP style-src); use classes or element.style');
    if (name === "srcdoc") throw new Error('"srcdoc" is not allowed');
    if (value === null || value === undefined || value === false) continue;
    const text = value === true ? "" : String(value);
    if (URL_ATTRS.has(name) && !isSafeUrl(text)) throw new Error(`unsafe URL in "${key}"`);
    node.setAttribute(key, text);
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
