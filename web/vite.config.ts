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

export default defineConfig({
  base: "./", // relative asset paths: works from GitHub Pages, Vercel or a local folder
  plugins: [contentSecurityPolicy()],
  build: { target: "es2022", sourcemap: true },
  worker: { format: "es" },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
