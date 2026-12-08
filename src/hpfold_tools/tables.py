"""LaTeX (booktabs) tables generated from experiment CSVs (PRD FR-A7; spec PFOLD-DOM-008).

No number in the paper is typed by hand: `make tables` regenerates every table.

* summary.tex — one row per sequence (ordered by length): n, E*, and per variant
  the mean ± sample std of the final best energy (best mean in bold) and the
  success rate. Runs without a valid fold are never averaged as 0: they are
  excluded from the mean and reported as a superscript "k NA".
* sensitivity.tex (with --sensitivity, instead of summary.tex and stats.tex) — one-at-a-time study: per
  sequence and variant, mean energy, change vs its ALG-tuned baseline, A12 = P(variant
  better than tuned) and the Holm-adjusted p over the whole table (spec PFOLD-DOM-017).
  The change vs tuned is a difference of means over VALID folds only, while A12 and p
  rank NA runs worst; NA runs are flagged on the mean cell.
* stats_matrix.tex — the same tests, one row per sequence and one column per pair (A12, * if significant).
* stats.tex — per sequence and pair: Vargha-Delaney A12 and the Holm-adjusted
  p-value over the whole table (`p_holm_global`, decision D23); p < 0.05 marked *.

Usage:  python -m hpfold_tools.tables results/main_2d.csv [--out paper/tables/main_2d]
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path

import pandas as pd

from hpfold_tools.analysis import (
    baseline_of,
    load_runs,
    pairwise,
    sensitivity,
    summarize,
)
from hpfold_tools.experiments import ROOT

SIGNIFICANCE = 0.05
P_FLOOR = 0.001
DECIMALS = 2
LATEX_SPECIALS = {"\\": r"\textbackslash{}", "_": r"\_", "&": r"\&", "%": r"\%", "#": r"\#", "$": r"\$"}


def escape(text: str) -> str:
    return "".join(LATEX_SPECIALS.get(ch, ch) for ch in str(text))


def format_p(p: float) -> str:
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return "--"
    if p < P_FLOOR:
        return "$<0.001$"
    mark = "^{*}" if p < SIGNIFICANCE else ""
    return f"${p:.3f}{mark}$"


def _ordered(df: pd.DataFrame, variants: list[str] | None = None) -> tuple[list[str], list[str]]:
    sequences = df.drop_duplicates("seq_id").sort_values(["n", "seq_id"])["seq_id"].tolist()
    present = list(dict.fromkeys(df["variant"]))
    if variants is None:
        return sequences, present
    unknown = [v for v in variants if v not in present]
    if unknown:
        raise ValueError(f"unknown variant(s) {unknown}; present: {present}")
    return sequences, list(variants)


def _mean_cell(stats: pd.Series, bold: bool) -> str:
    if stats["found"] == 0:
        cell = "--"
    elif math.isnan(stats["std"]):
        cell = f"${stats['mean']:.2f}$"
    else:
        cell = f"${stats['mean']:.2f} \\pm {stats['std']:.2f}$"
    if bold and stats["found"]:
        cell = f"{{\\boldmath{cell}}}"  # \\textbf does not embolden math
    failed = int(stats["runs"] - stats["found"])
    return cell + (f"\\textsuperscript{{{failed} NA}}" if failed else "")


def summary_table(df: pd.DataFrame, variants: list[str] | None = None) -> str:
    """Summary table; pass `variants` to keep it narrow (one column pair per variant)."""
    table = summarize(df)
    sequences, variants = _ordered(df, variants)
    spec = "lrr" + "rr" * len(variants)
    names = " & ".join(f"\\multicolumn{{2}}{{c}}{{{escape(v)}}}" for v in variants)
    rules = " ".join(f"\\cmidrule(lr){{{4 + 2 * i}-{5 + 2 * i}}}" for i in range(len(variants)))
    sub = " & ".join("Mean $\\pm$ SD & Succ." for _ in variants)  # Succ. = successful runs / runs
    lines = [f"\\begin{{tabular}}{{{spec}}}", "\\toprule",
             f"Seq & $n$ & $E^*$ & {names} \\\\", rules, f" & & & {sub} \\\\", "\\midrule"]
    for seq_id in sequences:
        part = df.loc[df["seq_id"] == seq_id].iloc[0]
        rows = {v: table.loc[(v, seq_id)] for v in variants if (v, seq_id) in table.index}
        means = [round(r["mean"], DECIMALS) for r in rows.values() if r["found"]]
        best = min(means) if means else None  # compare printed values, so ties are all bold
        cells = []
        for v in variants:
            stats = rows.get(v)
            if stats is None:
                cells += ["--", "--"]
                continue
            is_best = best is not None and stats["found"] and round(stats["mean"], DECIMALS) == best
            cells.append(_mean_cell(stats, is_best))
            successes = round(stats["success_rate"] * stats["runs"])
            cells.append(f"{successes}/{int(stats['runs'])}")  # exact count: never rounds 1/300 to 0%
        lines.append(f"{escape(seq_id)} & {int(part['n'])} & ${int(part['best_known'])}$ & "
                     + " & ".join(cells) + " \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", ""]
    return "\n".join(lines)


def stats_table(df: pd.DataFrame) -> str:
    tests = pairwise(df)
    sequences, _ = _ordered(df)
    lines = ["\\begin{tabular}{llrr}", "\\toprule",
             "Seq & Pair & $A_{12}$ & $p_{\\mathrm{Holm}}$ \\\\", "\\midrule"]
    for seq_id in sequences:
        if tests.empty or seq_id not in tests.index.get_level_values(0):
            continue
        for (a, b), row in tests.loc[seq_id].iterrows():
            lines.append(f"{escape(seq_id)} & {escape(a)} vs {escape(b)} & {row['a12']:.2f} & "
                         f"{format_p(row['p_holm_global'])} \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", ""]
    return "\n".join(lines)


def stats_matrix_table(df: pd.DataFrame) -> str:
    """The pairwise tests of stats.tex, one row per sequence and one column per pair.

    A cell is A12 (first algorithm of the pair better), starred when the same globally
    Holm-adjusted p as in stats.tex is below 0.05; the exact p values stay in stats.tex.
    """
    tests = pairwise(df)
    sequences, _ = _ordered(df)
    pairs = list(dict.fromkeys((a, b) for _, a, b in tests.index)) if not tests.empty else []
    header = " & ".join(f"{escape(a)}--{escape(b)}" for a, b in pairs)
    lines = [f"\\begin{{tabular}}{{l{'r' * len(pairs)}}}", "\\toprule", f"Seq & {header} \\\\", "\\midrule"]
    for seq_id in sequences:
        cells = []
        for a, b in pairs:
            if (seq_id, a, b) not in tests.index:
                cells.append("--")
                continue
            row = tests.loc[(seq_id, a, b)]
            star = "^{*}" if row["p_holm_global"] < SIGNIFICANCE else ""
            cells.append(f"${row['a12']:.2f}{star}$")
        lines.append(f"{escape(seq_id)} & " + " & ".join(cells) + " \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", ""]
    return "\n".join(lines)


def _signed(value: float) -> str:
    if math.isnan(value):
        return "--"
    rounded = round(value, DECIMALS) + 0.0  # + 0.0 turns -0.0 into 0.0: never print "-0.00"
    return f"${rounded:+.2f}$"


def sensitivity_table(df: pd.DataFrame) -> str:
    tests = sensitivity(df)
    table = summarize(df)
    sequences, variants = _ordered(df)
    # group by algorithm: each ALG-tuned baseline first, then its variants in order of appearance
    order = [v for base in dict.fromkeys(map(baseline_of, variants))
             for v in sorted((x for x in variants if baseline_of(x) == base), key=lambda x: x != base)]
    lines = ["\\begin{tabular}{llrrrr}", "\\toprule",
             "Seq & Variant & Mean & $\\Delta$ vs tuned & $A_{12}$ & $p_{\\mathrm{Holm}}$ \\\\", "\\midrule"]
    for seq_id in sequences:
        for variant in order:
            if (variant, seq_id) not in table.index:
                continue
            stats = table.loc[(variant, seq_id)]
            failed = int(stats["runs"] - stats["found"])
            mean = "--" if stats["found"] == 0 else f"${stats['mean']:.2f}$"
            mean += f"\\textsuperscript{{{failed} NA}}" if failed else ""
            if (seq_id, variant) in tests.index:
                row = tests.loc[(seq_id, variant)]
                rest = f"{_signed(row['mean'] - row['baseline_mean'])} & {row['a12']:.2f} & {format_p(row['p_holm'])}"
            else:
                rest = "baseline & -- & --"
            lines.append(f"{escape(seq_id)} & {escape(variant)} & {mean} & {rest} \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", ""]
    return "\n".join(lines)


def _star(row: pd.Series) -> str:
    """A12 of a sensitivity test, starred when its Holm-adjusted p is below 0.05."""
    star = "^{*}" if row["p_holm"] < SIGNIFICANCE else ""
    return f"${row['a12']:.2f}{star}$"


def sensitivity_wide_table(df: pd.DataFrame) -> str:
    """The sensitivity table with one row per variant and, per sequence, mean, change vs tuned and
    A12 (starred as significant by the same Holm-adjusted p as sensitivity.tex). Half as tall."""
    tests = sensitivity(df)
    table = summarize(df)
    sequences, variants = _ordered(df)
    order = [v for base in dict.fromkeys(map(baseline_of, variants))
             for v in sorted((x for x in variants if baseline_of(x) == base), key=lambda x: x != base)]
    names = " & ".join(f"\\multicolumn{{3}}{{c}}{{{escape(s)}}}" for s in sequences)
    rules = " ".join(f"\\cmidrule(lr){{{2 + 3 * i}-{4 + 3 * i}}}" for i in range(len(sequences)))
    sub = " & ".join("Mean & $\\Delta$ & $A_{12}$" for _ in sequences)
    lines = [f"\\begin{{tabular}}{{l{'rrr' * len(sequences)}}}", "\\toprule", f" & {names} \\\\", rules,
             f"Variant & {sub} \\\\", "\\midrule"]
    for variant in order:
        cells = []
        for seq_id in sequences:
            if (variant, seq_id) not in table.index:
                cells += ["--", "--", "--"]
                continue
            stats = table.loc[(variant, seq_id)]
            failed = int(stats["runs"] - stats["found"])
            mean = "--" if stats["found"] == 0 else f"${stats['mean']:.2f}$"
            cells.append(mean + (f"\\textsuperscript{{{failed} NA}}" if failed else ""))
            if (seq_id, variant) in tests.index:
                row = tests.loc[(seq_id, variant)]
                cells += [_signed(row["mean"] - row["baseline_mean"]), _star(row)]
            else:  # the ALG-tuned baseline is not tested against itself
                cells += ["--", "--"]
        lines.append(f"{escape(variant)} & " + " & ".join(cells) + " \\\\")
    lines += ["\\bottomrule", "\\end{tabular}", ""]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Write LaTeX tables for one experiment CSV.")
    parser.add_argument("csv", help="results/<experiment>.csv")
    parser.add_argument("--out", help="output directory (default: paper/tables/<experiment>)")
    parser.add_argument("--variants", help="comma-separated variant labels for the summary table")
    parser.add_argument("--sensitivity", action="store_true",
                        help="one-at-a-time study: write sensitivity.tex (vs ALG-tuned) instead of stats.tex")
    args = parser.parse_args(argv)
    selected = args.variants.split(",") if args.variants else None
    csv_path = Path(args.csv)
    out = Path(args.out) if args.out else ROOT / "paper" / "tables" / csv_path.stem
    out.mkdir(parents=True, exist_ok=True)
    df = load_runs(csv_path)
    if args.sensitivity:  # one row per variant; a summary with a column pair per variant is unusably wide
        (out / "sensitivity.tex").write_text(sensitivity_table(df), encoding="utf-8")
        (out / "sensitivity_wide.tex").write_text(sensitivity_wide_table(df), encoding="utf-8")
    else:
        (out / "summary.tex").write_text(summary_table(df, selected), encoding="utf-8")
        (out / "stats.tex").write_text(stats_table(df), encoding="utf-8")
        (out / "stats_matrix.tex").write_text(stats_matrix_table(df), encoding="utf-8")
    print(f"tables written to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
