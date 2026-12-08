"""LaTeX table tests (PRD FR-A7; plan T4.3; spec PFOLD-DOM-008)."""

import csv

import pytest

from hpfold_tools import analysis as an
from hpfold_tools import tables as tb
from hpfold_tools.experiments import COLUMNS


def _row(variant, seed, energy, seq_id="S1-1", n=20, best_known=-9, evals_to_best=100):
    return {
        "experiment": "t", "variant": variant, "algorithm": variant, "dim": 2, "seq_id": seq_id, "n": n,
        "seed": seed, "budget": 1000, "best_known": best_known,
        "best_energy": "" if energy is None else energy, "best_moves": "" if energy is None else "F" * (n - 2),
        "evaluations": 1000, "evals_to_best": "" if energy is None else evals_to_best,
        "target_reached": energy is not None and energy <= best_known, "runtime_s": 1.0, "params_hash": "x",
    }


@pytest.fixture
def runs(tmp_path):
    rows = ([_row("GA", s, e) for s, e in enumerate([-9, -8])]
            + [_row("ACO", s, e) for s, e in enumerate([-9, -9])]
            + [_row("PSO", s, e) for s, e in enumerate([-7, None])]
            + [_row("GA", s, -10, seq_id="S1-4", n=36, best_known=-14) for s in range(2)]
            + [_row("ACO", s, -12, seq_id="S1-4", n=36, best_known=-14) for s in range(2)]
            + [_row("PSO", s, -11, seq_id="S1-4", n=36, best_known=-14) for s in range(2)])
    path = tmp_path / "runs.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    return an.load_runs(path), path


def test_summary_table_structure_and_order(runs):
    df, _ = runs
    tex = tb.summary_table(df)
    assert "\\toprule" in tex and "\\midrule" in tex and "\\bottomrule" in tex
    assert tex.index("GA") < tex.index("ACO") < tex.index("PSO")  # variant order of first appearance
    assert tex.index("S1-1") < tex.index("S1-4")  # ordered by n
    s11 = next(line for line in tex.splitlines() if line.startswith("S1-1"))
    assert "& 20 &" in s11 and "& $-9$ &" in s11  # n and E*


def test_summary_cells(runs):
    df, _ = runs
    s11 = next(line for line in tb.summary_table(df).splitlines() if line.startswith("S1-1"))
    assert "$-8.50 \\pm 0.71$" in s11  # GA mean +- sample std
    assert "{\\boldmath$-9.00 \\pm 0.00$}" in s11  # ACO has the best mean -> bold math
    assert "& 1/2 &" in s11 and "& 2/2 &" in s11 and s11.rstrip(" \\").endswith("0/2")  # exact success counts
    assert "$-7.00$\\textsuperscript{1 NA}" in s11  # PSO: one valid run, one NA (never 0)


def test_stats_table_uses_global_holm_and_formats_p(runs):
    df, _ = runs
    tex = tb.stats_table(df)
    assert "\\toprule" in tex and "A_{12}" in tex
    tests = an.pairwise(df)
    row = tests.loc[("S1-4", "GA", "ACO")]
    line = next(x for x in tex.splitlines() if x.startswith("S1-4") and "GA vs ACO" in x)
    assert f"{row['a12']:.2f}" in line
    assert tb.format_p(row["p_holm_global"]) in line


def test_p_formatting_and_significance_mark():
    assert tb.format_p(0.0004) == "$<0.001$"
    assert tb.format_p(0.0123) == "$0.012^{*}$"
    assert tb.format_p(0.2) == "$0.200$"


def test_latex_escaping():
    assert tb.escape("GA_tuned & 5% #1") == "GA\\_tuned \\& 5\\% \\#1"


def test_cli_writes_both_tables(runs, tmp_path):
    _, path = runs
    out = tmp_path / "tex"
    assert tb.main([str(path), "--out", str(out)]) == 0
    assert "\\begin{tabular}" in (out / "summary.tex").read_text()
    assert "\\begin{tabular}" in (out / "stats.tex").read_text()


# ---------------------------------------------------------------- review round 1 ----

def _columns(spec_line):
    return len(spec_line.split("{")[2].rstrip("}"))


def _check_column_counts(tex):
    lines = tex.splitlines()
    width = _columns(lines[0])
    for line in lines:
        if line.endswith("\\\\") and "multicolumn" not in line:
            assert line.count("&") == width - 1, line


def test_every_row_has_as_many_cells_as_the_column_spec(runs):
    df, _ = runs
    _check_column_counts(tb.summary_table(df))
    _check_column_counts(tb.summary_table(df, variants=["GA", "PSO"]))
    _check_column_counts(tb.stats_table(df))


def test_variant_selection_keeps_tables_narrow(runs):
    df, _ = runs
    tex = tb.summary_table(df, variants=["ACO", "GA"])
    assert "PSO" not in tex and tex.index("ACO") < tex.index("GA")
    assert tex.splitlines()[0] == "\\begin{tabular}{lrrrrrr}"  # 3 + 2 x 2 columns


def test_unknown_variant_is_rejected(runs):
    df, _ = runs
    with pytest.raises(ValueError, match="variant"):
        tb.summary_table(df, variants=["SA"])


def test_bold_follows_the_printed_values(tmp_path):
    rows = [_row("GA", 0, -9), _row("GA", 1, -9), _row("ACO", 0, -9), _row("ACO", 1, -9)]
    path = tmp_path / "tie.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    s11 = next(x for x in tb.summary_table(an.load_runs(path)).splitlines() if x.startswith("S1-1"))
    assert s11.count("\\boldmath") == 2  # tied printed means are both bold


def test_all_na_variant_and_missing_variant(tmp_path):
    rows = ([_row("GA", s, -9) for s in range(2)] + [_row("PSO", s, None) for s in range(2)]
            + [_row("GA", s, -10, seq_id="S1-4", n=36, best_known=-14) for s in range(2)])
    path = tmp_path / "na.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    tex = tb.summary_table(an.load_runs(path))
    s11 = next(x for x in tex.splitlines() if x.startswith("S1-1"))
    s14 = next(x for x in tex.splitlines() if x.startswith("S1-4"))
    assert "--\\textsuperscript{2 NA} & 0/2" in s11  # all NA: no mean, never 0
    assert s14.rstrip(" \\").endswith("-- & --")  # PSO never ran on S1-4
    _check_column_counts(tex)


def test_cli_variants_flag(runs, tmp_path):
    _, path = runs
    out = tmp_path / "sel"
    assert tb.main([str(path), "--out", str(out), "--variants", "GA,ACO"]) == 0
    assert "PSO" not in (out / "summary.tex").read_text()


# ------------------------------------------------- sensitivity (T4.4, PFOLD-DOM-017) ----

def _write(path, rows):
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    return an.load_runs(path)


@pytest.fixture
def sens(tmp_path):
    rows = ([_row("GA-tuned", s, e) for s, e in enumerate([-9, -8, -8, -7])]
            + [_row("GA-pop50", s, e) for s, e in enumerate([-9, -9, -9, -8])]
            + [_row("GA-k5", s, e) for s, e in enumerate([-7, -7, None, -6])]
            + [_row("ACO-tuned", s, -8) for s in range(4)]
            + [_row("ACO-rho02", s, -8) for s in range(4)]
            + [_row("GA-tuned", s, -10, seq_id="S1-4", n=36, best_known=-14) for s in range(4)]
            + [_row("GA-pop50", s, -12, seq_id="S1-4", n=36, best_known=-14) for s in range(4)])
    return _write(tmp_path / "sens.csv", rows)


def test_sensitivity_compares_each_variant_with_its_own_tuned_baseline(sens):
    table = an.sensitivity(sens)
    assert set(table.index) == {("S1-1", "GA-pop50"), ("S1-1", "GA-k5"), ("S1-1", "ACO-rho02"),
                                ("S1-4", "GA-pop50")}  # baselines are not compared with themselves
    row = table.loc[("S1-1", "GA-pop50")]
    assert row["baseline"] == "GA-tuned"
    assert row["mean"] == pytest.approx(-8.75) and row["baseline_mean"] == pytest.approx(-8.0)
    assert row["a12"] == pytest.approx(an.a12([-9, -9, -9, -8], [-9, -8, -8, -7]))
    assert table.loc[("S1-1", "ACO-rho02"), "baseline"] == "ACO-tuned"
    assert table.loc[("S1-1", "ACO-rho02"), "a12"] == pytest.approx(0.5)
    assert table.loc[("S1-1", "ACO-rho02"), "p_raw"] == pytest.approx(1.0)  # identical samples


def test_sensitivity_na_is_excluded_from_means_and_counted(sens):
    row = an.sensitivity(sens).loc[("S1-1", "GA-k5")]
    assert row["mean"] == pytest.approx(-20 / 3)  # NA never averaged as 0
    assert row["found"] == 3 and row["runs"] == 4


def test_sensitivity_holm_is_over_the_whole_table(sens):
    table = an.sensitivity(sens)
    assert table["p_holm"].tolist() == pytest.approx(an.holm(table["p_raw"].tolist()))
    assert (table["p_holm"] >= table["p_raw"]).all()


def test_sensitivity_rejects_a_variant_without_baseline(tmp_path):
    df = _write(tmp_path / "nobase.csv", [_row("GA-tuned", 0, -9), _row("PSO-w05", 0, -8)])
    with pytest.raises(ValueError, match="PSO-tuned"):
        an.sensitivity(df)


def test_sensitivity_table_rows_and_formatting(sens):
    tex = tb.sensitivity_table(sens)
    _check_column_counts(tex)
    lines = tex.splitlines()
    pop50 = next(x for x in lines if x.startswith("S1-1") and "GA-pop50" in x)
    row = an.sensitivity(sens).loc[("S1-1", "GA-pop50")]
    assert "$-8.75$" in pop50 and "$-0.75$" in pop50  # mean and the change vs tuned
    assert f"{row['a12']:.2f}" in pop50 and tb.format_p(row["p_holm"]) in pop50
    k5 = next(x for x in lines if x.startswith("S1-1") and "GA-k5" in x)
    assert "\\textsuperscript{1 NA}" in k5
    tuned = next(x for x in lines if x.startswith("S1-1") and "GA-tuned" in x)
    assert "$-8.00$" in tuned  # the baseline row shows its mean, no test against itself
    assert tex.index("S1-1") < tex.index("S1-4")
    assert tex.index("GA-tuned") < tex.index("GA-pop50") < tex.index("ACO-tuned")


def test_cli_sensitivity_flag_writes_sensitivity_not_all_pairs(sens, tmp_path):
    path = tmp_path / "sens.csv"
    out = tmp_path / "tex"
    assert tb.main([str(path), "--out", str(out), "--sensitivity"]) == 0
    assert "\\begin{tabular}" in (out / "sensitivity.tex").read_text()
    assert not (out / "stats.tex").exists()


def test_sensitivity_all_na_variant_prints_dashes_never_zero(tmp_path):
    df = _write(tmp_path / "allna.csv", [_row("GA-tuned", s, -8) for s in range(3)]
                + [_row("GA-pm01", s, None) for s in range(3)])
    line = next(x for x in tb.sensitivity_table(df).splitlines() if "GA-pm01" in x)
    assert line.startswith("S1-1 & GA-pm01 & --\\textsuperscript{3 NA} & -- & 0.00 &")  # NA ranked worst
    row = an.sensitivity(df).loc[("S1-1", "GA-pm01")]
    assert row["found"] == 0 and row["a12"] == 0.0


def test_sensitivity_baseline_missing_on_one_sequence_is_an_error(tmp_path):
    df = _write(tmp_path / "partial.csv", [_row("GA-tuned", 0, -9), _row("GA-k5", 0, -9),
                                           _row("GA-k5", 0, -10, seq_id="S1-4", n=36, best_known=-14)])
    with pytest.raises(ValueError, match="S1-4"):
        an.sensitivity(df)


def test_sensitivity_delta_never_prints_negative_zero(tmp_path):
    rows = ([_row("GA-tuned", s, e) for s, e in enumerate([-8, -9, -9])]
            + [_row("GA-k5", s, e) for s, e in enumerate([-9, -8, -9])])
    line = next(x for x in tb.sensitivity_table(_write(tmp_path / "z.csv", rows)).splitlines() if "GA-k5" in x)
    assert "$+0.00$" in line and "-0.00" not in line
    assert tb._signed(-0.004) == "$+0.00$"


def test_cli_sensitivity_skips_the_unusably_wide_summary(sens, tmp_path):
    out = tmp_path / "tex2"
    assert tb.main([str(tmp_path / "sens.csv"), "--out", str(out), "--sensitivity"]) == 0
    assert not (out / "summary.tex").exists()


# --- PFOLD-DOM-031: compact pairwise table (one row per sequence, one column per pair) ---

def test_stats_matrix_has_one_row_per_sequence_and_one_column_per_pair(runs):
    df, _ = runs
    tex = tb.stats_matrix_table(df)
    _check_column_counts(tex)
    header = next(line for line in tex.splitlines() if line.startswith("Seq"))
    assert header.index("GA--ACO") < header.index("GA--PSO") < header.index("ACO--PSO")
    rows = [line for line in tex.splitlines() if line.startswith("S1-")]
    assert [r.split(" & ")[0] for r in rows] == ["S1-1", "S1-4"]  # ordered by n


def test_stats_matrix_cell_is_a12_starred_by_the_same_global_holm_as_stats(runs):
    df, _ = runs
    tests = an.pairwise(df)
    line = next(x for x in tb.stats_matrix_table(df).splitlines() if x.startswith("S1-4"))
    for (a, b), row in tests.loc["S1-4"].iterrows():
        star = "^{*}" if row["p_holm_global"] < tb.SIGNIFICANCE else ""
        assert f"${row['a12']:.2f}{star}$" in line, (a, b)


def test_cli_writes_the_stats_matrix(runs, tmp_path):
    _, path = runs
    out = tmp_path / "tex"
    assert tb.main([str(path), "--out", str(out)]) == 0
    assert "\\begin{tabular}" in (out / "stats_matrix.tex").read_text()


def test_stats_matrix_prints_dashes_for_a_missing_pair_never_a_number(tmp_path):
    rows = ([_row("GA", s, -9) for s in range(3)] + [_row("ACO", s, -8) for s in range(3)]
            + [_row("PSO", s, -7) for s in range(3)]
            + [_row(v, s, -10, seq_id="S1-4", n=36, best_known=-14) for v in ("GA", "ACO") for s in range(3)])
    path = tmp_path / "gap.csv"
    _write(path, rows)
    tex = tb.stats_matrix_table(an.load_runs(path))
    _check_column_counts(tex)
    s14 = next(line for line in tex.splitlines() if line.startswith("S1-4"))
    assert s14 == "S1-4 & $0.50$ & -- & -- \\\\"  # GA--PSO and ACO--PSO: no PSO runs on S1-4


def test_stats_matrix_stars_only_significant_cells(tmp_path):
    rows = [_row(v, s, e) for s in range(30) for v, e in (("GA", -9), ("ACO", -9), ("PSO", -5))]
    path = tmp_path / "sig.csv"
    _write(path, rows)
    line = next(x for x in tb.stats_matrix_table(an.load_runs(path)).splitlines() if x.startswith("S1-1"))
    assert "$0.50$" in line and "$1.00^{*}$" in line  # GA = ACO not starred; both beat PSO, starred


# --- PFOLD-DOM-032: sensitivity table with one row per variant (half the height, fits a column) ---

def test_sensitivity_wide_has_one_row_per_variant_grouped_by_algorithm(sens):
    tex = tb.sensitivity_wide_table(sens)
    _check_column_counts(tex)
    rows = [line.split(" & ")[0] for line in tex.splitlines() if line.endswith("\\\\") and "-" in line.split(" & ")[0]]
    assert rows == ["GA-tuned", "GA-pop50", "GA-k5", "ACO-tuned", "ACO-rho02"]
    header = next(line for line in tex.splitlines() if "multicolumn" in line)
    assert header.index("S1-1") < header.index("S1-4")  # sequences ordered by n


def test_sensitivity_wide_cells_match_the_long_table(sens):
    tests = an.sensitivity(sens)
    lines = tb.sensitivity_wide_table(sens).splitlines()
    pop50 = next(x for x in lines if x.startswith("GA-pop50"))
    for seq_id in ("S1-1", "S1-4"):
        row = tests.loc[(seq_id, "GA-pop50")]
        star = "^{*}" if row["p_holm"] < tb.SIGNIFICANCE else ""
        assert f"${row['a12']:.2f}{star}$" in pop50
    assert "$-8.75$ & $-0.75$" in pop50 and "$-12.00$ & $-2.00$" in pop50
    k5 = next(x for x in lines if x.startswith("GA-k5"))
    assert "\\textsuperscript{1 NA}" in k5  # NA flagged, never averaged as 0
    assert k5.rstrip(" \\").endswith("-- & -- & --")  # GA-k5 was not run on S1-4
    tuned = next(x for x in lines if x.startswith("GA-tuned"))
    assert tuned.startswith("GA-tuned & $-8.00$ & -- & --")  # baseline: its mean, no test against itself


def test_cli_sensitivity_also_writes_the_wide_table(sens, tmp_path):
    path = tmp_path / "sens.csv"
    out = tmp_path / "tex"
    assert tb.main([str(path), "--out", str(out), "--sensitivity"]) == 0
    assert "\\begin{tabular}" in (out / "sensitivity_wide.tex").read_text()
