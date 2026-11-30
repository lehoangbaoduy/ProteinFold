"""Link-preview image for the web page (spec PFOLD-DOM-025).

Draws web/public/og-image.png (1200 x 630, the size link previews use) from real results: the best
ACO fold on S1-7 in results/main_2d.csv, picked like the talk slides (lowest energy, then lowest
seed). The output is byte-reproducible, so regenerating it does not churn git.

Usage:  python -m hpfold_tools.site_assets [--out web/public/og-image.png]
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

from hpfold_tools.analysis import load_runs
from hpfold_tools.experiments import load_benchmarks
from hpfold_tools.talk import best_run
from hpfold_tools.visualize import plot_fold

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CSV = ROOT / "results" / "main_2d.csv"
DEFAULT_OUT = ROOT / "web" / "public" / "og-image.png"
VARIANT, SEQ_ID = "ACO", "S1-7"
SIZE_IN, DPI = (12.0, 6.3), 100  # 1200 x 630 px
PAPER, INK, INK_2 = "#F6F5F1", "#1A1D21", "#474E59"


def _minus(value: int) -> str:
    return f"\u2212{-value}" if value < 0 else str(value)  # typographic minus, as on the page


def og_image(csv_path: str | Path = DEFAULT_CSV, out: str | Path = DEFAULT_OUT) -> dict[str, Any]:
    """Draw the preview and return where it went and which run it shows."""
    row = best_run(load_runs(csv_path), VARIANT, SEQ_ID)
    bench = load_benchmarks()[SEQ_ID]
    energy, seed = int(row["best_energy"]), int(row["seed"])
    fig = plt.figure(figsize=SIZE_IN, dpi=DPI, facecolor=PAPER)
    try:
        fig.text(0.06, 0.74, "ProteinFold", fontsize=58, fontweight="bold", family="serif", color=INK)
        fig.text(0.06, 0.63, "HP lattice protein folding by search", fontsize=22, color=INK)
        fig.text(0.06, 0.45, "Watch a genetic algorithm, ant colony optimisation\nand particle swarm search "
                 "for low-energy folds,\nlive in your browser. A search, not a trained model.",
                 fontsize=16, color=INK_2, linespacing=1.55, va="center")
        fig.text(0.06, 0.12, f"Shown: the best {VARIANT} fold on {SEQ_ID} (n = {len(bench['sequence'])}), "
                 f"E = {_minus(energy)}\nbest known {_minus(bench['best_known_energy'])} · seed {seed} · EECS 6180, University of Toledo",
                 fontsize=14, color=INK_2, linespacing=1.5)
        ax = fig.add_axes((0.61, 0.08, 0.36, 0.84))
        plot_fold(bench["sequence"], str(row["best_moves"]), int(row["dim"]), ax=ax)
        ax.set_title("")
        ax.set_facecolor(PAPER)
        out = Path(out)
        out.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(out, dpi=DPI, facecolor=PAPER, metadata={"Software": None})  # no version stamp
    finally:
        plt.close(fig)
    return {"path": out, "energy": energy, "seed": seed}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Draw the web page's link-preview image from results/.")
    parser.add_argument("--csv", default=str(DEFAULT_CSV), help="main 2D results CSV")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="output PNG (default: web/public/og-image.png)")
    args = parser.parse_args(argv)
    info = og_image(args.csv, args.out)
    print(f"{info['path']}: best {VARIANT} fold on {SEQ_ID}, E = {info['energy']}, seed {info['seed']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
