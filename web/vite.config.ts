import { loadEnv } from "vite";
import { defineConfig, type Plugin } from "vitest/config";

// Production Content-Security-Policy (defence in depth: the code already never parses markup).
// Only the built page gets it: the dev server injects inline styles for hot reload.
// 'wasm-unsafe-eval' lets the page compile WebAssembly; workers get their own (header) policy.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "proteinfold-csp",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
  };
}

// Absolute address of the published site, used only by the link-preview tags in index.html
// (og:url, og:image must be absolute). Override when hosting elsewhere: SITE_URL=https://.../ npm run build
export const DEFAULT_SITE_URL = "https://lehoangbaoduy.github.io/ProteinFold/";

function siteUrl(url: string): Plugin {
  // an absolute https URL ending in "/" that is already in canonical form: quotes, angle brackets or
  // spaces would be percent-encoded by URL, so href would differ; no query or fragment
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (parsed?.protocol !== "https:" || parsed.href !== url || !url.endsWith("/") || parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`SITE_URL must be an absolute https URL ending in /, got ${url}`);
  }
  return { name: "proteinfold-site-url", transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", () => url) };
}

export default defineConfig(({ mode }) => ({
  base: "./", // relative asset paths: works from GitHub Pages, Vercel or a local folder
  plugins: [contentSecurityPolicy(), siteUrl(loadEnv(mode, ".", "").SITE_URL ?? DEFAULT_SITE_URL)],
  build: { target: "es2022", sourcemap: true },
  worker: { format: "es" },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
}));
