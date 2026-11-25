// Entry point of the ProteinFold site. Fonts and icons are self-hosted (bundled from npm), the
// data comes from web/public/data (written by hpfold_tools.export_web) and nothing else is
// fetched except the self-hosted Python runtime used by the workers.
import "@fontsource/source-serif-4/600.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@phosphor-icons/web/regular";
import "@phosphor-icons/web/fill";
import "./styles/tokens.css";
import "./styles/app.css";

import { mountPage } from "./app/page";
import { parseBenchmarks, parseDefaults } from "./solver/options";
import { createSolverWorker } from "./worker/create";
import { SolverPool, defaultPoolSize } from "./worker/pool";

async function loadJson(url: URL): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.pathname}: HTTP ${String(response.status)}`);
  return response.json() as Promise<unknown>;
}

async function main(): Promise<void> {
  const root = document.getElementById("app");
  if (!root) return;
  const base = new URL("./", document.baseURI);
  let defaults = null;
  let benchmarks = null;
  try {
    const [d, b] = await Promise.all([loadJson(new URL("data/defaults.json", base)), loadJson(new URL("data/benchmarks.json", base))]);
    defaults = parseDefaults(d);
    benchmarks = parseBenchmarks(b);
  } catch {
    // reported below
  }
  if (!defaults || !benchmarks) {
    root.textContent = "The site data could not be loaded. Reload the page to try again.";
    return;
  }
  mountPage(root, {
    defaults,
    benchmarks,
    query: location.search,
    createPool: (emit) =>
      new SolverPool({ size: defaultPoolSize(navigator.hardwareConcurrency), baseUrl: base.href, createWorker: createSolverWorker, onEvent: emit }),
  });
}

void main();
