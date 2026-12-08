"""Talk slides filled from the generated numbers (plan T6.2; spec PFOLD-DOM-019).

The slides follow the paper's rule: no result is typed by hand. The template
paper/talk/slides.template.html writes `{{pf:study_2d/ACO/S1-9/best}}` wherever a number
goes; this module looks the key up in paper/generated/numbers.tex (written by
hpfold_tools.paper_numbers), turns the LaTeX value into plain text ("\\ensuremath{-49}" -> "−49",
"p=3.7\\times 10^{-4}" -> "p = 3.7 × 10⁻⁴") and writes paper/talk/slides.html.
An unknown key or a malformed placeholder is an error, and then nothing is written.

With --figures it also draws, from results/, the best ACO fold of S1-1 (2D) and of S2-1 (3D)
and the S1-9 convergence panel as large single images for the slides (paper/talk/fig/), so no
picture is hand-made either.

Usage:  python -m hpfold_tools.talk [--figures] [--template ...] [--numbers ...] [--out ...]
"""

from __future__ import annotations

import argparse
import html
import os
import re
import sys
from pathlib import Path

import pandas as pd

from hpfold_tools.analysis import load_runs
from hpfold_tools.experiments import ROOT, load_benchmarks
from hpfold_tools.figures import convergence_figure
from hpfold_tools.figures import save as save_figure
from hpfold_tools.visualize import save_fold

PLACEHOLDER = re.compile(r"\{\{pf:([A-Za-z0-9_./-]+)\}\}")
ANY_PLACEHOLDER = re.compile(r"\{\{.*?\}\}", re.DOTALL)
ENTRY = re.compile(r"^\\expandafter\\def\\csname pf@(.+?)\\endcsname\{(.*)\}$")
SUPERSCRIPT = str.maketrans("-0123456789", "⁻⁰¹²³⁴⁵⁶⁷⁸⁹")
MINUS = "−"
THIN_SPACE = " "
SLIDE_CONVERGENCE = (("study_2d", "S1-9", "convergence_study_2d_s1-9"),)
SLIDE_FOLDS = (("study_2d", "ACO", "S1-1", "s1-1_aco_best.png"), ("study_3d", "ACO", "S2-1", "s2-1_aco_best.png"))
TEXT_SPECIALS = [("\\textbackslash{}", "\\"), ("\\textasciitilde{}", "~"), ("\\textasciicircum{}", "^"),
                 ("\\_", "_"), ("\\%", "%"), ("\\&", "&"), ("\\#", "#"), ("\\$", "$"), ("\\{", "{"), ("\\}", "}"),
                 ("\\,", THIN_SPACE)]


def latex_to_text(value: str) -> str:
    text = value.strip()
    math = text.startswith("\\ensuremath{") and text.endswith("}")
    if math:
        text = text[len("\\ensuremath{"):-1]
        text = re.sub(r"\s*\\times\s*10\^\{(-?\d+)\}", lambda m: " × 10" + m.group(1).translate(SUPERSCRIPT), text)
        text = re.sub(r"^p\s*([=<])\s*", r"p \1 ", text)
        text = re.sub(r"(^|[\s(])-(?=\d)", lambda m: m.group(1) + MINUS, text)
    for latex, plain in TEXT_SPECIALS:
        text = text.replace(latex, plain)
    return text


def parse_numbers(tex: str) -> dict[str, str]:
    return {m.group(1): m.group(2) for line in tex.splitlines() if (m := ENTRY.match(line))}


def render(template: str, numbers: dict[str, str]) -> str:
    malformed = [p for p in ANY_PLACEHOLDER.findall(template) if not PLACEHOLDER.fullmatch(p)]
    if malformed:
        raise ValueError(f"malformed placeholder(s): {malformed}")

    def fill(match: re.Match[str]) -> str:
        key = match.group(1)
        if key not in numbers:
            raise KeyError(f"unknown number key {key} (regenerate paper/generated/numbers.tex or fix the slide)")
        text = latex_to_text(numbers[key])
        if text == "NA" or any(ch in text for ch in "\\{}"):
            raise ValueError(f"number {key} is {numbers[key]!r}: missing or not convertible to slide text")
        return html.escape(text)

    return PLACEHOLDER.sub(fill, template)


def best_run(df: pd.DataFrame, variant: str, seq_id: str) -> pd.Series:
    """The run with the lowest energy (ties: lowest seed); runs without a valid fold are skipped."""
    runs = df.loc[(df["variant"] == variant) & (df["seq_id"] == seq_id)].dropna(subset=["best_energy"])
    if runs.empty:
        raise ValueError(f"no valid run of {variant} on {seq_id}")
    return runs.sort_values(["best_energy", "seed"], kind="stable").iloc[0]


def fold_figure(csv_path: str | Path, variant: str, seq_id: str, sequence: str, out: str | Path) -> Path:
    df = load_runs(csv_path)
    row = best_run(df, variant, seq_id)
    title = f"{seq_id}: best {variant} fold (seed {int(row['seed'])})"  # plot_fold adds the energy
    return save_fold(sequence, str(row["best_moves"]), int(row["dim"]), out, title=title)


def draw_slide_figures(out_dir: Path) -> None:
    benchmarks = load_benchmarks()
    for exp, variant, seq_id, name in SLIDE_FOLDS:
        fold_figure(ROOT / "results" / f"{exp}.csv", variant, seq_id, benchmarks[seq_id]["sequence"], out_dir / name)
    for exp, seq_id, name in SLIDE_CONVERGENCE:
        save_figure(convergence_figure(ROOT / "results" / f"{exp}.csv", sequences=[seq_id]), out_dir, name)


def main(argv: list[str] | None = None) -> int:
    talk = ROOT / "paper" / "talk"
    parser = argparse.ArgumentParser(description="Fill the talk slides with the generated numbers.")
    parser.add_argument("--template", default=str(talk / "slides.template.html"))
    parser.add_argument("--numbers", default=str(ROOT / "paper" / "generated" / "numbers.tex"))
    parser.add_argument("--out", default=str(talk / "slides.html"))
    parser.add_argument("--figures", action="store_true", help="also draw the slide folds from results/")
    args = parser.parse_args(argv)
    out = Path(args.out)
    try:
        numbers = parse_numbers(Path(args.numbers).read_text(encoding="utf-8"))
        page = render(Path(args.template).read_text(encoding="utf-8"), numbers)  # validate before drawing
        if args.figures:
            draw_slide_figures(talk / "fig")
        temp = out.with_name(out.name + ".tmp")
        try:
            temp.write_text(page, encoding="utf-8")
            os.replace(temp, out)
        finally:
            temp.unlink(missing_ok=True)
    except (KeyError, ValueError, OSError) as exc:
        message = exc.args[0] if isinstance(exc, KeyError) and exc.args else exc
        print(f"slides not written: {message}", file=sys.stderr)
        return 1
    print(f"slides written to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
