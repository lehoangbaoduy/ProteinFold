// Internals heatmap (design handoff README §Heatmap; PFOLD-DOM-014): chain positions x moves,
// each cell the series colour at opacity = value (ACO pheromone, PSO probabilities, GA move
// frequencies, all in 0..1). SVG rects with crisp edges; 490 cells at most (98 x 5).

import { el, svgEl } from "./dom";

export interface HeatmapModel {
  columns: string[];
  rows: number;
  rowLabels: string[];
  cells: { row: number; col: number; value: number }[];
}

const CELL_W = 20;
const GRID_H = 150;

export function heatmapModel(matrix: readonly (readonly number[])[], dim: 2 | 3): HeatmapModel {
  const columns = dim === 2 ? ["F", "L", "R"] : ["F", "L", "R", "U", "D"];
  const rows = matrix.length;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns.length; c++) {
      const v = matrix.at(r)?.at(c) ?? 0;
      cells.push({ row: r, col: c, value: Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0 });
    }
  }
  return { columns, rows, rowLabels: rows === 0 ? [] : rows === 1 ? ["1"] : ["1", String(rows)], cells };
}

export function renderHeatmap(model: HeatmapModel, color: string, title: string): HTMLElement {
  const width = model.columns.length * CELL_W;
  const cellH = model.rows > 0 ? GRID_H / model.rows : GRID_H;
  const svg = svgEl("svg", {
    viewBox: `0 0 ${String(width)} ${String(GRID_H)}`,
    preserveAspectRatio: "none",
    "shape-rendering": "crispEdges",
    role: "img",
    "aria-label": `${title}: ${String(model.rows)} chain positions by ${String(model.columns.length)} moves, values from 0 to 1`,
  });
  svg.appendChild(svgEl("rect", { class: "pf-heat-base", x: 0, y: 0, width, height: GRID_H }));
  for (const cell of model.cells) {
    svg.appendChild(
      svgEl("rect", {
        class: "pf-heat-cell",
        x: cell.col * CELL_W,
        y: Math.round(cell.row * cellH * 1000) / 1000,
        width: CELL_W,
        height: Math.round(cellH * 1000) / 1000,
        fill: color,
        "fill-opacity": String(Math.round(cell.value * 1000) / 1000),
      }),
    );
  }
  const header = el("div", { class: "pf-heat-cols", "aria-hidden": "true" }, model.columns.map((c) => el("span", {}, [c])));
  const rowLabels = el("div", { class: "pf-heat-rows", "aria-hidden": "true" }, model.rowLabels.map((l) => el("span", {}, [l])));
  const gradient = el("span", { class: "pf-heat-gradient" });
  gradient.style.backgroundImage = `linear-gradient(to right, var(--pf-heat-base), ${color})`;
  const legend = el("div", { class: "pf-heat-legend", "aria-hidden": "true" }, [el("span", {}, ["0"]), gradient, el("span", {}, ["1"])]);
  return el("div", { class: "pf-heat" }, [header, el("div", { class: "pf-heat-body" }, [rowLabels, el("div", { class: "pf-heat-grid" }, [svg])]), legend]);
}
