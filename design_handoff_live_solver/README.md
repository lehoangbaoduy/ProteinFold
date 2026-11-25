# Handoff: ProteinFold Live solver

## Overview
The Live solver is the single page of the ProteinFold site (EECS 6180, University of Toledo).
- A visitor types or picks an HP sequence, chooses lattices (2D, 3D or both), algorithms (GA, ACO, PSO), an effort level and a seed, then presses **Run**.
- Each algorithm × lattice runs in its own Pyodide web worker. The page shows a live **race**: one panel per run, grouped into a **2D square lattice** section and a **3D cubic lattice** section.
- Each panel redraws the best fold so far, a convergence step chart, an internals heatmap and a progress bar.
- When the runs end, each lattice gets a comparison table, and benchmark sequences get a badge against the best known energy.

The page will be shown live on a lecture-hall projector during a 15-minute talk. Legibility from the back of the room drives the sizes. There is also a **Presentation mode** switch.

**Wording rule:** this is *search, not training*. Never use "AI", "model", "trained" or "prediction" anywhere in the UI.

## About the design files
The files in `prototype/` are **design references built in HTML**. They show the intended look and behaviour; they are not production code.
- They run on a private templating runtime (`support.js`).
- The search is **simulated** in JavaScript (`pf-core.js`, simulated annealing seeded by the seed field). The three real example folds from the brief replace the final fold of three panels.
- Reproduce the design in the existing `web/` codebase (plain TypeScript, SVG, three.js, Vite), using its modules: `solver/input.ts`, `solver/options.ts`, `worker/*`, `share/url.ts`.

Open `prototype/ProteinFold Live Solver.dc.html` in a browser to try it.
- In the console, `pfDemo('<state>')` jumps to a state: `empty`, `invalid`, `loading`, `ready`, `running`, `cancelled`, `finished`, `nofold`, `joberror`, `runtimefail`.
- `pfSet({...})` sets raw state.
- You can also open the file with a hash: `#state=finished`, or `#state=running&pm=1` for presentation mode.
- `prototype/ProteinFold Design Board.dc.html` is a one-page reference sheet: tokens, every component, and the page at 1440 and 390 px.

## Fidelity
**High fidelity.** Colours, type, spacing, copy, states and interactions are final. Match them closely.

Prototype-only things that must **not** ship:
- the "Fold from the paper's example run" / "Simulated in this prototype" line under each panel title
- the simulated search, and the `pfDemo` / `pfSet` hooks
- CDN loading of fonts, icons and three.js

---

## Page layout (desktop, about 1440 px)
- **Page:** background `#F6F5F1`.
- **Content column:** `max-width: 1680px`, centred, padding `40px 32px 80px`.
  - Presentation mode: `28px 32px 64px`. Under 760 px: `24px 16px 64px`.
- **Gap between page sections:** 32 px.

Order, top to bottom:
1. Header
2. Page intro
3. Input card (in presentation mode, a summary bar instead)
4. Race area. Exactly one of:
   - empty block (no valid sequence)
   - waiting panels (valid sequence, not run yet)
   - the race (a run exists)
5. Footnote, once results exist
6. Toast (fixed position)

### 1. Header
- **Bar:** white, bottom border `1px #DEDAD2`, min-height 72 px.
  - Inner padding `0 32px` (16 px under 760 px). The same 1680 px max width.
  - Flex row with wrap, gap `4px 32px`.
- **Left:**
  - "ProteinFold" in Source Serif 4, 600, 28 px, letter-spacing −0.01em.
  - Then "HP lattice folding by search · EECS 6180, University of Toledo" in IBM Plex Sans 15 px `#5E6570`.
  - Baseline-aligned, gap 14 px.
- **Right: Presentation mode switch.**
  - A `button role="switch" aria-checked`, followed by the label "Presentation mode" (16 px).
  - Track: 40×22, border `1.5px #1A1D21`, fully rounded.
  - Knob: 15 px circle.
  - Off: white track, ink knob at left 2 px. On: ink track, white knob at left 20 px.

### 2. Page intro
- **H1** "Live solver": Source Serif 4, 600, 44 px (34 px under 760 px), line-height 1.1, letter-spacing −0.01em.
- **Lead** (18 px, line-height 1.5, `#474E59`, max-width 72ch): "Type an HP sequence, choose the algorithms and watch them search for a low-energy fold. Every run is a fresh search in your browser: nothing is trained in advance and nothing is stored."

### 3. Input card
- **Card:** white, `1px #DEDAD2`, radius 8.
- **Columns:** two at ≥ 1000 px wide, `minmax(0,1.15fr) minmax(0,1fr)`, with a `1px #ECE9E2` rule between them. Below 1000 px they stack, with the rule under the first column.
- **Column padding:** 24 px. Vertical gap 14 px (left) and 20 px (right).

**Left column: Sequence**
- **Header row:**
  - `<label>` "Sequence" in Source Serif 4, 600, 24 px.
  - On the right, stats in 16 px `#474E59`, tabular:
    - valid input: "n = 20 · 10 H · 10 P"
    - empty: "n = 0"
    - invalid: "12 characters"
- **Textarea:**
  - IBM Plex Mono 22 px, line-height 1.45, letter-spacing 0.06em.
  - Padding `12px 14px`, border `1px #B9B4AA`, radius 6, min-height 88 px, `resize: vertical`.
  - `spellcheck=false`. Placeholder "e.g. HPHPPHHPHPPHPHHPPHPH".
- **Helper** (15 px `#5E6570`): "H and P only, 3 to 100 residues. Case and spaces are ignored."
- **Error state:**
  - The textarea border becomes `2px #B42318` and gets `aria-invalid="true"`.
  - The helper is replaced by `role="alert"` text in 16 px `#B42318` with a Phosphor `warning-circle` icon (20 px) and 8 px gap.
  - The messages are exactly those from `parseSequence` in `input.ts`:
    - "The sequence may contain only H and P."
    - "The sequence needs at least 3 residues."
    - "The sequence may have at most 100 residues in the browser (longer runs would take too long)."
    - "The input is too long (more than 10000 characters)."
  - An empty box shows no error, only the helper.
- **Residue strip** (valid input only): one 11 px circle per residue, flex-wrap, gap 3 px.
  - H: fill `#B5306A`, border `1.5px #6E1840`.
  - P: white fill, border `1.5px #7D838C`.
  - `aria-hidden`.
- **Preset row** (flex-wrap, gap 12, bottom-aligned, 6 px top margin):
  - **Benchmark preset:** label 16/500, native `<select>`.
    - Style: 16 px, padding `10px 12px`, border `1px #B9B4AA`, radius 6, full width.
    - First option "Choose a benchmark…", then `<optgroup label="2D square lattice">` and `<optgroup label="3D cubic lattice">`.
    - Option text comes from `presetLabel()`, e.g. "S1-1 · 2D · n = 20 · best known −9 · Thachuk et al. 2007".
    - The selection follows the textarea: if the typed sequence equals a benchmark, that option is selected, otherwise the placeholder.
  - **Length:** number input, min 3, max 100, width 84 px, default 24.
  - **Random:** secondary button with the Phosphor `shuffle` icon. It fills the textarea with `randomSequence(length)`, clamping the length to 3–100.

**Right column: options**
- **Lattice:** segmented control with options 2D, 3D, Both (default Both).
  - Container: `1px #B9B4AA` border, radius 8, padding 3, gap 3.
  - Option: 16/500, padding `8px 16px`, radius 6, transparent. Selected: `#1A1D21` background, white text, `aria-pressed`.
- **Algorithms:** three toggle buttons, GA, ACO and PSO, all on by default. Gap 8. Each is `aria-pressed`, with a `title` giving the full name ("Genetic algorithm", "Ant colony optimisation", "Particle swarm (probability-based)").
  - Shared: padding `8px 14px`, border 2 px, radius 8, 16/500, icon 20 px with 8 px gap.
  - On: border = series colour, background = series soft, icon `ph-fill ph-check-square` in the series colour.
  - Off: border `#DEDAD2`, white background, text `#5E6570`, icon `ph ph-square` in `#9A958B`.
  - With all three off, Run is disabled and the hint reads "Choose at least one algorithm."
- **Effort:** segmented control with Quick, Standard and Thorough (default Standard). Each option stacks two lines:
  - the name, 16/500
  - the estimate, 14 px: `#5E6570`, or `#E9E7E1` when selected.
    - With a valid sequence: the slowest selected run from `estimateSeconds(n, budget, alg)`, formatted "under 1 s", "≈ 12 s" or "≈ 2 min".
    - Otherwise: "c = 2", "c = 5" or "c = 12".
  - Budget line under the control (15 px `#5E6570`, tabular):
    - valid sequence: "Budget per run: 5,000 evaluations, max(5,000, 5·n²)"
    - otherwise: "Budget per run: max(5,000, c·n²) evaluations"
- **Stop at the best known energy:** checkbox, 20 px, `accent-color: #1A1D21`, default on.
  - Second line, 15 px `#5E6570`: "Benchmark sequences only. A run ends early once it reaches the published value."
  - Maps to `SolverState.stopAtBestKnown`.
- **Seed:**
  - Label 16/500.
  - Mono number input, 150 px wide, default 12345, clamped to 0–2147483647.
  - A 44×44 icon button (`dice-five`, `aria-label` "New random seed") that calls `randomSeed()`.
  - Helper "Same seed, same run." (15 px `#5E6570`).
- **Advanced parameters:** a native `<details>`, collapsed, with a `1px #ECE9E2` top rule and 12 px top padding.
  - **Summary:** "Advanced parameters" (16/500), then "· tuned values from the paper" (400, `#5E6570`).
  - **Note** (15 px `#474E59`): "Defaults from main_2d.toml, the configuration used for the paper."
    - Once any value differs from its default, a small "Reset to tuned values" button appears (`arrow-counter-clockwise` icon, 15 px, padding `4px 10px`, radius 6).
  - **Grid:** `repeat(auto-fit, minmax(250px,1fr))`, gap `20px 28px`. One column per algorithm.
    - Column header: a 12 px swatch with radius 3, plus the algorithm name in 16/600.
    - Each row is a 2-column grid, `minmax(0,1fr) 118px`, IBM Plex Mono 14 px `#474E59`: the parameter name, then its control.
  - **Controls:**
    - Categorical parameters use a `<select>`: `strategy` (penalty, repair), `crossover` (one_point, two_point, uniform), `topology` (global, ring), `deposit` (iteration_best, global_best, both).
    - Everything else is a text input. GA `pm` is empty with the placeholder "auto", meaning null.
  - **Defaults:** every key from `defaults.json`, in that file's order.
  - **Validation:** the same rules and messages as `checkOverride` in `options.ts`.
    - An invalid field gets a `2px #B42318` border, `aria-invalid`, and the message under it (14 px `#B42318`, `role=alert`), e.g. "Parameter pop_size for GA is too large."
    - The first error also replaces the Run hint, shown in red, and disables Run.
- **Loading strip** (runtime loading only; sits between the columns and the action row):
  - Container: top border `1px #DEDAD2`, background `#FBFAF7`, padding `16px 24px`, gap 10, `role=status aria-live=polite`.
  - Title row: the current stage name (17/500) and, on the right, "About 15 MB, first visit only. Cached for offline use afterwards." (15 px `#5E6570`).
  - Progress bar: 8 px high, track `#ECE9E2`, fill `#1A1D21`, fully rounded.
  - Stage list (16 px, gap `8px 24px`): "Loading the Python runtime", "Loading numpy", "Loading the solver".
    - Done: `check-circle`, text `#1A1D21`.
    - Current: `circle-dashed`, text `#1A1D21`.
    - Pending: `circle`, text `#5E6570`.
  - Drive it from the worker's `{type:"loading", stage}` messages. The Run button stays disabled until `ready`.
- **Runtime failed strip** (replaces the loading strip):
  - Container: top border `1px #E8B4AC`, background `#FDF6F5`, `role=alert`.
  - Phosphor `plugs` icon, 24 px, `#B42318`.
  - Title "The solver could not be loaded" (17/600, `#B42318`).
  - Body (16 px): "The Python runtime did not finish downloading. Check the connection and try again. After one successful visit the site also works offline."
  - Secondary button "Try again" (`arrow-clockwise`, `1px #1A1D21` border) that re-initialises the pool.
- **Action row:** top border `1px #DEDAD2`, padding `16px 24px`, flex-wrap, gap `12px 16px`.
  - **Run:**
    - 20/600, `play` icon, padding `12px 28px`, `2px #1A1D21` border, radius 8, white background.
    - Hover: `#1A1D21` background, white text.
    - Disabled: opacity 0.45, `cursor: not-allowed`.
  - **Cancel** (replaces Run while any panel is running): the same box with the `stop` icon. Hover background `#F1EFEA`.
  - **Run hint** (16 px `#474E59`; `#B42318` for parameter errors). In priority order:
    - "Run becomes available when the solver has loaded."
    - "The solver is unavailable."
    - "{k} of {N} runs still searching."
    - "Enter a sequence to run."
    - "Fix the sequence to run."
    - "Choose at least one algorithm."
    - the first parameter error
    - "{N} runs side by side · {estimate}"
  - A flexible spacer comes next, then:
  - **Share link:** secondary button with the `link` icon.
    - Disabled until the sequence is valid.
    - Encodes the sequence, lattice, algorithms, effort and seed with `share/url.ts`, copies the link, then shows the toast "Link copied: it reopens these inputs and seed".
  - **Export:** secondary button with the `download-simple` and `caret-down` icons, `aria-haspopup=menu`. Disabled until every run has stopped.
    - Menu: opens above the button, right-aligned. White, `1px #B9B4AA` border, radius 8, `box-shadow 0 8px 24px rgba(26,29,33,.12)`, padding 6, min-width 230.
    - Items (16 px, padding `10px 12px`, radius 6, hover `#F1EFEA`): "Folds as PNG" (`image`), "Folds as SVG" (`file-svg`), "Results as JSON" (`brackets-curly`).
  - **Secondary button style:** 16 px, padding `10px 16px`, `1px #B9B4AA` border, radius 8, white background, hover `#F1EFEA`, disabled opacity 0.45.

**Presentation mode: summary bar** (replaces the input card unless the user presses Edit)
- **Card:** padding `16px 24px`, flex-wrap, gap `16px 24px`.
- **Contents:**
  - Label (14 px `#5E6570`): "Sequence · S1-1 · n = 20".
  - The sequence (mono 22 px, letter-spacing 0.06em, breaks anywhere).
  - Options summary (17 px `#474E59`): "2D + 3D · GA, ACO, PSO · Standard · seed 12345".
  - "Edit inputs" secondary button (`sliders-horizontal` icon), which expands the full card.
  - The Run / Cancel button.
- **Also in presentation mode:** the content is scaled with `zoom: 1.15` when the viewport is ≥ 1200 px wide.

### 4a. Empty race (no valid sequence, nothing run yet)
- **Container:** `1px dashed #B9B4AA`, radius 8, padding `32px 24px`, gap 14.
- **Heading:** "Nothing to race yet" (serif 600, 26 px).
- **Text** (17 px `#474E59`, max 60ch): "Enter a sequence above, or start from a published benchmark. Each selected algorithm then gets its own panel on each lattice."
- **Quick picks:** secondary buttons for S1-1, S1-2, S1-3 and S2-1. Each shows the id (600) and then "2D · n = 20" (15 px `#5E6570`).

### 4b. Waiting panels (valid sequence, not run yet)
- **Heading:** "The race" (serif 600, 32 px).
- **Summary** (17 px): "S1-1 · n = 20 · Standard · 5,000 evaluations per run".
- **Lattice groups:** the same structure as 4c. The group subtitle is "3 runs".
- **Waiting cards:**
  - `1.5px dashed #B9B4AA` border, radius 8, padding 18, min-height 150, background `#FBFAF7`.
  - Swatch, then the algorithm (serif 24/600, series text colour), then the lattice (17 px).
  - "5,000 evaluations · under 1 s" (16 px).
  - "Waiting for Run" (15 px `#5E6570`), pinned to the bottom.

### 4c. The race
- **Header row** (flex-wrap, bottom-aligned):
  - "The race" (serif 600, 32 px).
  - Summary (17 px `#474E59`): "S1-1 · n = 20 · Standard · 5,000 evaluations per run · seed 12345".
  - Progress (17/500, `aria-live=polite`): "3 of 6 runs finished", or "All 6 runs stopped".
  - **Legend** on the right (16 px, gap `8px 20px`):
    - "H hydrophobic": filled 13 px H dot.
    - "P polar": hollow 11 px dot.
    - "H–H contact (−1 each)": 26 px dashed line `#B5306A`, 2 px, dash 5 4.
    - "Start (bead 0)": an ink ring around a P dot.
- **Honesty note** (always visible while panels exist):
  - `role=note`, background `#F1EFEA`, `1px #DEDAD2` border, radius 8, padding `12px 16px`, 17 px, line-height 1.45, Phosphor `info` icon 22 px.
  - Text: "A single run is one random sample. The paper's conclusions rest on 30 runs per algorithm."
- **Lattice groups:** one per selected lattice, 2D first.
  - Container: top border `1px #DEDAD2`, padding-top 20, gap 14.
  - **Group header** (flex-wrap, centred, gap `8px 16px`):
    - Title: "2D square lattice" / "3D cubic lattice" (serif 600, 28 px).
    - Progress (17 px `#474E59`): "2 of 3 finished".
    - A spacer.
    - **Badge**, only when the sequence is a benchmark of this lattice and some run has a valid fold. Pill: padding `5px 14px`, 16/500, `nowrap`, 8 px icon gap. It reflects the best energy in the group, via `gapBadge()`:
      - reached: `#1A1D21` background, white text, `check-circle`, "Reached best known −9"
      - better: same style, `star`, "Better than best known −9"
      - gap: white background, `1px #B9B4AA` border, `arrows-down-up`, "Gap 2 from best known −9"
    - **Reference note** (15 px `#5E6570`):
      - benchmark of this lattice: "S1-1 · best known −9 · Thachuk et al. 2007"
      - benchmark of the other lattice: "S1-1 is a 2D benchmark, so there is no 3D reference energy."
      - not a benchmark: "Not a benchmark sequence, so there is no reference energy."
  - **Panel grid:** gap 20, `align-items: stretch`.
    - ≥ 1240 px wide: one column per selected algorithm (normally 3).
    - 820–1239 px: 2 columns.
    - Below 820 px: 1 column.
  - **Comparison table**, once every run has stopped (see Components).
- **Footnote** after all groups, once results exist (15 px `#5E6570`): "Energies are comparable only within one lattice. Seed 12345 for every run; the same seed reproduces the same search."

### 6. Toast
- Fixed, horizontally centred, 24 px from the bottom.
- `#1A1D21` background, white 16 px text, padding `12px 18px`, radius 8, `check` icon, `role=status`.
- Disappears after 2.6 s.

---

## Components

### Race panel (`prototype/RacePanel.dc.html`)
- **Card:** white, radius 8, `overflow: hidden`, flex column, full height of its grid cell.
- **Border:**
  - running: `1px #DEDAD2`
  - finished, cancelled or no valid fold: `#B9B4AA`
  - error: `#E8B4AC`
- **Top bar:** 5 px, filled with the series colour.

Top to bottom:
1. **Header** (padding `14px 16px 0`, flex-wrap, gap 10):
   - **Title:** GA / ACO / PSO in serif 600, 26 px, series *text* colour.
   - **Lattice:** "2D square" / "3D cubic", 17 px `#474E59`.
   - A spacer.
   - **Status pill:** `role=status`, 15/500, padding `3px 10px`, fully rounded, `nowrap`, 6 px icon gap.
     - **Running:** series soft background, series text colour, an 8 px dot in the series colour pulsing opacity 1 → 0.2 → 1 over 1.2 s ease-in-out (static under `prefers-reduced-motion`), "Running".
     - **Finished:** white, `1px #1A1D21` border, `check`, "Finished".
     - **No valid fold:** same style, "Finished · no valid fold".
     - **Cancelled:** `#F1EFEA` background, `#474E59` text, `1px #9A958B` border, `stop`, "Cancelled".
     - **Error:** `#FDF0EE` background, `#B42318` text, `1px #E8B4AC` border, `warning`, "Error".
2. **Energy block** (padding `10px 16px 14px`, flex-wrap, bottom-aligned, gap 16):
   - "Best energy" in 14 px `#5E6570`.
   - **Energy value:** 56 px / 600, tabular, line-height 1, letter-spacing −0.01em. Use a true minus sign (U+2212): "−9".
     - no valid fold: **"NA"**, never 0
     - error: "—"
   - **Beside it**, stacked with 6 px gap:
     - contacts line (17 px `#474E59`): "9 H–H contacts", "1 H–H contact", "No valid fold found", or "No result"
     - **badge** (same pill as the group badge, 15 px, padding `3px 10px`; plus an "NA · best known −9" variant using `minus-circle`), only when the sequence is a benchmark of this lattice
     - or "No 3D reference for S1-1" (15 px `#5E6570`) when it is a benchmark of the other lattice
3. **Fold area:** 250 px high, background `#FBFAF7`, top and bottom borders `1px #ECE9E2`, `position: relative`.
   - **2D:** the fold SVG inset by 10 px.
   - **3D:** the three.js view, full size.
   - **No valid fold:** a block at left, centred vertically, padding 24:
     - heading "No valid fold found" (18/600, `prohibit` icon)
     - body (16 px `#474E59`, max 36ch): "The search used all 5,000 evaluations without finding a self-avoiding fold. The energy is reported as NA, not 0."
   - **Error:** background `#FDF6F5`, heading "This run stopped with an error" (18/600 `#B42318`, `warning` icon), then the error text (16 px, plain text only; the message comes from `errorMessage()` in `protocol.ts`).
   - **Cancelled:** an overlay tag at top-left 10/10, "Cancelled · best fold so far": white, `1px dashed #9A958B`, radius 6, 15/500, `stop` icon. The best fold so far stays drawn underneath.
4. **Charts row** (hidden on error): padding `12px 16px 0`, flex-wrap, gap 16, top-aligned.
   - Convergence block: `flex: 1 1 220px; min-width: 220px`, caption "Best energy vs evaluations" (14 px `#5E6570`).
   - Heatmap block, captioned (14 px `#5E6570`, max-width 120 px):
     - GA: "Population move frequency"
     - ACO: "Pheromone (normalised)"
     - PSO: "Move probabilities"
   - When the panel is narrow, the heatmap wraps below the chart.
5. **Progress** (padding `12px 16px 14px`, pinned to the bottom with `margin-top: auto`):
   - **Bar:** `role=progressbar`, 8 px high, track `#ECE9E2`, fully rounded. Fill is the series colour while running and `#474E59` once done. Width = evaluations / budget.
   - **Text row** (16 px `#474E59`, tabular, space-between):
     - left: "3,022 / 5,000 evaluations"
     - right: "2.9 s" while running, "Done in 2.9 s" when finished, "Stopped at 2.1 s" when cancelled
   - **Optional note** (15 px `#5E6570`):
     - "Stopped early: the best known energy was reached." (target reached, so the bar is not full)
     - "Cancelled: the best fold so far is kept."
6. **Metrics**: a `<details>` (collapsed) with a top rule `#ECE9E2`, shown once the run has stopped and is not an error.
   - Summary "Metrics and move string" (16/500, padding `12px 16px`).
   - A `<dl>` grid (`auto 1fr`, gap `6px 16px`, 16 px; `dt` in `#5E6570`):
     - Energy E
     - H–H contacts
     - Valid (Yes/No)
     - Evaluations used
     - Evaluations to best
     - Runtime
     - Seed
   - Then "Moves" (14 px caption) and the move string (IBM Plex Mono 15 px, breaks anywhere).
   - Missing values show "NA".

**Data mapping** (`protocol.ts`):

| Panel element | Source |
|---|---|
| Energy | `frame.best_energy` / `result.best_energy` |
| Fold | `best_coords` + `best_contacts` (frame), or `coords` + `contacts` (result) |
| Progress | `frame.evals` / `frame.budget` |
| Heatmap | `frame.matrix` |
| Convergence | `result.history`; while running, accumulate a point from each frame whose `best_energy` changed |
| Evaluations to best | `result.evals_to_best` |
| Runtime | `result.runtime_s` |

- **Cancelled:** terminate the worker and keep the last frame.
- **No valid fold:** `best_moves === null` at the end.

### 2D fold (`prototype/Fold2D.dc.html`)
- **Geometry:**
  - An SVG whose `viewBox` is in lattice units: the bead bounding box plus 1 unit on every side and 0.3 padding. `preserveAspectRatio="xMidYMid meet"`.
  - Lattice y points **up**, so negate y when drawing.
  - All strokes use `vector-effect: non-scaling-stroke`.
- **Grid:** a line through every integer x and y across the box, `1px #E6E2DA`.
- **H–H contacts:** lines between bead centres, `2px #B5306A`, `stroke-dasharray: 5 4`, drawn under the chain.
- **Chain:** a polyline through the beads in order, `3px #3A4048`, round joins and caps.
- **Start marker:** a ring of radius 0.52 around bead 0, `2px #1A1D21`, plus the text "start" at (x − 0.45, y − 0.62). The text is IBM Plex Sans 500, `max(0.36, span × 0.045)` units.
- **Beads:**
  - H: radius 0.30, fill `#B5306A`, stroke `1.75px #6E1840`.
  - P: radius 0.24, fill white, stroke `1.75px #7D838C`.
- **Accessibility:** `role=img`, `aria-label` like "2D fold of 20 residues with 9 H–H contacts".
- **Export:** the PNG/SVG export uses this same drawing.

### 3D fold (`prototype/fold3d.js`, a custom element)
- **Scene:**
  - three.js `WebGLRenderer` with antialias and alpha, pixel ratio ≤ 2.
  - `PerspectiveCamera(40)`.
  - `HemisphereLight(#ffffff, #d8d4cc, 1.6)` plus `DirectionalLight(#ffffff, 1.4)` at (5, 8, 6).
- **Coordinates:** centre the chain on its centroid. Map the lattice (x, y, z) to three.js (x, z, −y), so lattice z is up.
- **Beads:** spheres with `MeshStandardMaterial`.
  - H: radius 0.30, `#B5306A`, roughness 0.45.
  - P: radius 0.22, `#D5D8DD`, roughness 0.6.
- **Bonds:** cylinders of radius 0.075, `#3A4048`.
- **Contacts:** `LineDashedMaterial` `#B5306A`, dash 0.14, gap 0.1.
- **Start marker:** a torus (radius 0.42, tube 0.04, `#1A1D21`) at bead 0, turned to face the camera on every render.
- **Interaction:** `OrbitControls` for rotate and zoom. Render on demand, on the controls' `change` event.
- **Framing:**
  - Camera at (1.5r, 1.1r, 2.1r), looking at the origin, where r = max(2, maximum bead distance).
  - Re-frame after every rebuild **until the user first drags**. A fold that starts as a straight chain and then compacts must not end up tiny.
  - A "Reset view" button re-frames and turns auto-framing back on.
- **Overlay row** (bottom: 8 px; left 10 px, right 8 px):
  - Hint "Drag to rotate · scroll to zoom" (13 px `#5E6570`), hidden when the view is under 340 px wide.
  - "Reset view" button (`arrow-counter-clockwise` icon, 14/500, padding `6px 10px`, `1px #B9B4AA`, radius 6, white).
- **Cleanup:** dispose geometries on rebuild, and the renderer on disconnect.

### Convergence chart (`prototype/Convergence.dc.html`)
- **Size:** width 100%, `aspect-ratio 300 / 170`. The SVG `viewBox` is 0 0 300 170; the plot spans x 40 → 294 and y 10 → 140.
- **Y axis:** energy, with **0 at the top**; lower is better, so the line descends.
  - Bottom: yLo = min(−2, best known, lowest energy so far) − 1.
  - Ticks every `ceil(|yLo|/4)`, as gridlines `1px #ECE9E2`.
  - x axis: `1px #9A958B`.
- **X axis:** evaluations from 0 to the budget. Ticks "0", the half budget ("2.5k") and "5k evals".
- **Labels:** **HTML overlays** positioned in percentages, so they never scale: 14 px `#5E6570`, tabular. This keeps them legible at any panel width.
- **Series line:** a step path (horizontal, then vertical, through each improvement), extended horizontally to the current evaluation count.
  - Stroke 3.5 px in the series colour, round joins.
  - An end dot of radius 4.5 in the series colour with a 1.5 px white stroke.
- **Best known reference:** a dashed line, `1.5px #1A1D21`, dash 6 5, labelled "best known −9" at the top-right of the line (13 px, on a white 85% background).
- **Empty:** "No valid fold yet" (15 px `#5E6570`).

### Heatmap (`prototype/Heatmap.dc.html`)
- **Data:** the frame's `matrix`.
  - Rows: chain positions 1 … n−2 (up to 98).
  - Columns: F L R in 2D, F L R U D in 3D.
  - Values: 0–1.
- **Columns:** 20 px wide each, with mono 14 px column headers.
- **Rows:** labels "1" and the last row number at top and bottom (13 px `#5E6570`).
- **Grid:** 150 px tall, rows scaled to fit (≈ 1.5 px per row at 98 rows; use 196 px for a full 2 px), crisp edges.
  - Base `#F4F2EC`, outline `1px #DEDAD2`.
  - Each cell is filled with the series colour at opacity equal to its value.
- **Legend:** "0", then a 6 px gradient from `#F4F2EC` to the series colour, then "1".
- **Accessibility:** `role=img` with a summary `aria-label`.
- **Rendering:** a canvas is fine in production, since rows × columns can reach 490 cells.

### Comparison table (one per lattice)
- **Caption:** "2D comparison" / "3D comparison" (16/500).
- **Wrapper:** white, `1px #DEDAD2`, radius 8, `overflow-x: auto`. The table's min-width is 900 px.
- **Columns** (header 14/500 `#474E59`, padding `12px 16px`, bottom rule `1px #B9B4AA`):

  | Algorithm | Energy E | H–H contacts | Valid | Evals used | Evals to best | Runtime | Status | Moves |
  |---|---|---|---|---|---|---|---|---|

  - Numbers are right-aligned and tabular.
  - Rows have a bottom rule `1px #ECE9E2`.
- **Cells:**
  - Algorithm: a row header with a 12 px swatch.
  - Energy: 22 px.
  - Moves: mono 14 px, breaking anywhere, max 280 px wide.
  - An error row shows "—" for valid, evaluations, evaluations to best and moves.
- **Best row** (lowest valid energy in this lattice): row background `#FBFAF7`, energy weight 700, and a "Best" pill (13/600, `1px #1A1D21`, fully rounded) before the value. Weight and label mark it, not just colour.

### Benchmark badge, honesty note, loading indicator
Specified above under the race group header, the race header and the input card.

---

## Interactions & behaviour
- **Typing:** the input is validated on every change. The residue strip, stats, preset selection, effort estimates and Run state all update live.
- **Run:**
  - Builds the jobs with `buildJobs(state, defaults, benchmarks, overrides)`. A returned `error` shows as the Run hint.
  - Starts all jobs at once in the pool, one worker per job. Panels appear immediately in the running state.
  - The order is: lattice 2D then 3D; within each lattice, GA, ACO, PSO.
- **Live updates:**
  - Redraw a panel's fold only when the best energy improves.
  - The progress bar, elapsed time and heatmap update on every frame. Frames arrive at most about every 100 ms.
  - The header progress text is `aria-live`.
- **Finishing:**
  - Panels finish independently. A finished panel switches to the finished pill, the full-ink border and the neutral progress fill, and its Metrics expander appears, while the other panels keep moving.
  - A panel with **stop at best known** can finish early. Its bar then stays partial, with the "Stopped early…" note.
- **Cancel:** terminates the running workers. The best fold so far stays visible with the Cancelled pill and overlay tag. Runs that had already finished are unaffected.
- **Presentation mode:**
  - The switch collapses the inputs to the summary bar and enlarges the content (`zoom 1.15` at ≥ 1200 px).
  - "Edit inputs" re-opens the card, and pressing Run collapses it again.
- **Reduced motion:** the pulsing dot is static and there are no transitions. Live redraws still happen, because they are data changes, not animation.
- **Focus:** a `3px #1A1D21` outline with a 2 px offset (`:focus-visible`) on every control. Every control is a native `button`, `input`, `select` or `details`.

## State management
**Page state:**
- `sequenceText`
- `lattice` (2D | 3D | Both)
- `algorithms` (a set)
- `effort`
- `seed`
- `stopAtBestKnown`
- `overrides`
- `randomLength`
- `runtime` (loading | ready | failed, plus the stage name)
- `presentation`
- `editInputs`

**Run state:**
- `meta`: sequence, n, benchmark, budget, effort, seed, lattices, algorithms
- `panels[]`: id, alg, dim, status (running | finished | cancelled | nofold | error), last frame, result, errorText, start time

**The 10 states, with their screenshots:**

| State | Trigger | Screenshot |
|---|---|---|
| Empty | no text | `1440/01-empty`, `1440/03-empty-race` |
| Invalid input | `parseSequence` error | `1440/04-invalid-input`, `390/01-invalid-input` |
| Loading the runtime | first visit, before `ready` | `1440/02-loading-runtime` |
| Ready | valid input, runtime ready, no run | `1440/05-ready-inputs`, `1440/06-ready-race`, `390/03-ready` |
| Running | at least one panel running | `1440/08-running-2d`, `1440/09-running-3d`, `1440/19`–`20` (presentation mode) |
| Cancelled | Cancel pressed | `1440/10-cancelled` |
| Finished | all panels stopped | `1440/11`–`15`, `390/04`–`08` |
| No valid fold | `best_moves === null` at the end | `1440/16-no-valid-fold` |
| Job error | worker `error` with an id | `1440/17-job-error` |
| Runtime failed to load | init error or timeout | `1440/18-runtime-failed` |

`1440/07-advanced-param-error` shows Advanced validation.

**Data:** fetch `web/public/data/defaults.json` and `benchmarks.json` at start, and parse them with `parseDefaults` and `parseBenchmarks`. Nothing else is fetched.

## Responsive
The main targets are 1280–1920 px; the page must also work at 390 px.

| Width | Input card | Panel grid |
|---|---|---|
| < 760 px | single column | 1 column |
| 760–819 px | single column | 1 column |
| 820–999 px | single column | 2 columns |
| 1000–1239 px | 2 columns | 2 columns |
| ≥ 1240 px | 2 columns | one column per algorithm |

- **Under 760 px:**
  - Header padding drops to 16 px, the H1 to 34 px, and the content padding to `24px 16px 64px`.
  - The comparison tables scroll horizontally.
- **Panel charts:** the heatmap wraps below the convergence chart when the panel is too narrow for both.
- **3D hint:** hidden under 340 px.

## Design tokens
All tokens are in `tokens.css`. Key values:
- **Colour:**
  - paper `#F6F5F1`, surface `#FFFFFF`, sunk `#FBFAF7`, note `#F1EFEA`
  - rules `#DEDAD2`, `#ECE9E2`, `#B9B4AA`
  - ink `#1A1D21`, `#474E59`, `#5E6570`
  - H `#B5306A` / `#6E1840`, P `#FFFFFF` / `#7D838C`, chain `#3A4048`
  - GA `#0072B2` (text `#005A8C`, soft `#E6F0F7`), ACO `#D55E00` (`#A84A00`, `#FBEEE5`), PSO `#009E73` (`#007A59`, `#E3F3EE`)
  - error `#B42318`
- **Type:** Source Serif 4 600 for headings; IBM Plex Sans 400/500/600 for body, labels and numbers; IBM Plex Mono for sequences, moves and parameters. Sizes: 56 / 44 / 32 / 28 / 26 / 24 / 22 / 20 / 18 / 17 / 16 / 15 / 14. Body copy is never under 16 px.
- **Spacing:** 4, 8, 12, 16, 20, 24, 32, 48.
- **Radii:** 6 (inputs), 8 (cards and buttons), 999 (pills).
- **Shadow:** only the Export menu and the toast use one.
- **Structure:** outlined primary action, segmented controls, and the field and card anatomy follow the Nocturne system. Its dark palette was deliberately **not** used; the brief asks for a light academic look.

## Assets
- **Fonts** (all SIL OFL, self-host under `web/public/fonts/`): Source Serif 4 (600, optical size 8–60), IBM Plex Sans (400, 500, 600), IBM Plex Mono (400, 500). The prototype loads them from Google Fonts.
- **Icons:** Phosphor (MIT), regular weight plus the fill weight for `check-square`. Self-host the font or inline the SVGs.

  | Group | Icons |
  |---|---|
  | Actions | play, stop, shuffle, dice-five, link, download-simple, caret-down, sliders-horizontal, arrow-counter-clockwise, arrow-clockwise |
  | Status and feedback | warning-circle, warning, info, check, check-circle, circle, circle-dashed, prohibit, plugs |
  | Checkboxes | square, check-square |
  | Badges | arrows-down-up, star, minus-circle |
  | Export menu | image, file-svg, brackets-curly |

- **three.js** 0.160, with `examples/jsm/controls/OrbitControls`, installed from npm.
- **Data:** `web/public/data/defaults.json` and `benchmarks.json` (already in the repo).
- There are no images.

## Files in this package
- `README.md`: this spec.
- `HANDOFF_PROMPT.md`: a ready-to-paste prompt for Claude Code.
- `tokens.css`: design tokens as CSS custom properties.
- `screenshots/1440/*.png`: 20 desktop captures, rendered at 1440 CSS px.
- `screenshots/390/*.png`: 8 phone captures.
- `prototype/`: the HTML design reference.
  - `ProteinFold Live Solver.dc.html`: the page, with state, logic and copy.
  - `RacePanel.dc.html`, `Fold2D.dc.html`, `Convergence.dc.html`, `Heatmap.dc.html`: the components.
  - `fold3d.js`: the 3D view custom element.
  - `pf-core.js`: benchmarks, the decoder and energy (they mirror `hp_model.py`), the simulated search and the panel view-model.
  - `ProteinFold Design Board.dc.html`: the reference sheet.
  - `support.js`: the runtime that lets the `.dc.html` files open in a browser.

Screenshots were captured from the prototype, so panels say "Simulated in this prototype". Energies and folds other than the three example runs from the brief are simulated.
