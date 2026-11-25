# Handoff prompt (paste into Claude Code at the root of lehoangbaoduy/ProteinFold)

You are implementing the **Live solver** page of ProteinFold in `web/`. It is a plain TypeScript + SVG + three.js site built with Vite, with no framework. The design package is in `design_handoff_live_solver/`:

- `README.md`: the full spec. Read it first, end to end.
- `tokens.css`: design tokens. Copy it into `web/src/styles/` and use the variables everywhere.
- `screenshots/1440/` and `screenshots/390/`: every state at both target widths.
- `prototype/`: the HTML prototype. Open `prototype/ProteinFold Live Solver.dc.html` in a browser to click through it. Treat it as a **reference for look and behaviour only**. Do not ship it or copy its framework: it uses a private templating runtime (`support.js`) and a **simulated** search in `pf-core.js`.

What already exists and must be reused, not rewritten:
- `web/src/solver/input.ts`: `parseSequence`, `budgetFor`. Its error strings are the ones shown in the UI.
- `web/src/solver/options.ts`: `parseDefaults`, `parseBenchmarks`, `buildJobs`, `presetLabel`, `gapBadge`, `estimateSeconds`, `randomSequence`, `randomSeed`, `formatEnergy`, `sourceLabel`.
- `web/src/worker/pool.ts`, `protocol.ts`, `runtime.ts`, `solver.worker.ts`: the Pyodide worker pool, the frame/result messages and the loading stages.
- `web/src/share/url.ts`: share-link encoding.
- `web/public/data/defaults.json` and `benchmarks.json`: presets and tuned parameters.

Build order:
1. Self-host the fonts (Source Serif 4 600; IBM Plex Sans 400/500/600; IBM Plex Mono 400/500) and the Phosphor icons (regular and fill weights) under `web/public/`. No runtime CDN calls. three.js comes from npm.
2. Add `tokens.css` and the base styles: body reset, the focus ring, and the reduced-motion rule.
3. Build the page shell: header with the presentation-mode switch, page intro, and the input card (sequence, presets, random, lattice, algorithms, effort, stop-at-best-known, seed, Advanced). Use the exact copy from the README.
4. Write the renderers as standalone modules taking plain data, each with a unit test:
   - `fold2d.ts` (SVG)
   - `fold3d.ts` (three.js)
   - `convergence.ts` (SVG)
   - `heatmap.ts` (SVG or canvas)
5. Build the race panel component and the lattice-grouped race grid. Wire them to `SolverPool`: every `frame` message updates its panel; `result` finishes it; Cancel terminates the workers and keeps each panel's last frame, labelled "Cancelled".
6. Add the per-lattice comparison tables, benchmark badges, honesty note, Export (PNG/SVG of each fold, JSON of results) and Share link.
7. Implement all 10 states listed in README §State management, checking each against its screenshot.
8. Make it responsive (README §Responsive). Check 1280, 1440, 1920 and 390 px.
9. Check accessibility: WCAG AA contrast, keyboard operation, `aria-live` progress, and `prefers-reduced-motion`.

Hard rules from the brief:
- Never call this "AI", "model", "trained" or "prediction". It is a search that starts from scratch on every run.
- A missing energy is shown as **NA**, never 0.
- Colour is never the only signal: H beads are filled and larger, P beads are hollow, and every series is labelled by name.
- Minimum body text is 16 px, and energy numbers are large.
- The honesty note is always visible near the results.

When done, run `npm test` and `npm run lint` in `web/`. Then compare each state against `screenshots/` and list any deviations.
