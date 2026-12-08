"""Paper numbers tests (plan T6.1; spec PFOLD-DOM-018): no number in the prose is typed by hand."""

import csv
import json
import re

import pytest

from hpfold_tools import analysis as an
from hpfold_tools import paper_numbers as pn
from hpfold_tools.experiments import COLUMNS


def _row(variant, seed, energy, seq_id="S1-1", n=20, best_known=-9, runtime=1.5):
    return {
        "experiment": "demo", "variant": variant, "algorithm": variant.split("-")[0], "dim": 2,
        "seq_id": seq_id, "n": n, "seed": seed, "budget": 10000, "best_known": best_known,
        "best_energy": "" if energy is None else energy, "best_moves": "" if energy is None else "F" * (n - 2),
        "evaluations": 10000, "evals_to_best": "" if energy is None else 100,
        "target_reached": energy is not None and energy <= best_known, "runtime_s": runtime, "params_hash": "x",
    }


def _experiment(tmp_path, name, rows, variants):
    path = tmp_path / f"{name}.csv"
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    meta = {"config": {"name": name, "budget_c": 20, "budget_min": 10000, "seeds": 3, "dim": 2},
            "variants": {v: {"algorithm": v.split("-")[0], "params": p} for v, p in variants.items()}}
    (tmp_path / f"{name}.meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return path


@pytest.fixture
def demo(tmp_path):
    rows = ([_row("GA", s, e) for s, e in enumerate([-9, -8, -8])]
            + [_row("ACO", s, e) for s, e in enumerate([-9, -9, -9])]
            + [_row("PSO", s, e) for s, e in enumerate([-7, None, -6])]
            + [_row("GA", s, -10, seq_id="S1-4", n=36, best_known=-14) for s in range(3)]
            + [_row("ACO", s, -12, seq_id="S1-4", n=36, best_known=-14) for s in range(3)]
            + [_row("PSO", s, -11, seq_id="S1-4", n=36, best_known=-14) for s in range(3)])
    return _experiment(tmp_path, "demo", rows, {"GA": {"pop_size": 100, "strategy": "repair"},
                                                "ACO": {"rho": 0.1}, "PSO": {"w": 0.7}})


def test_counts_budget_and_instances(demo):
    nums = pn.collect(demo)
    assert nums["demo/runs"] == "18" and nums["demo/sequences"] == "2" and nums["demo/seeds"] == "3"
    assert nums["demo/budget_c"] == "20" and nums["demo/budget_min"] == "10\\,000"  # thin-space thousands
    assert nums["demo/cpu_hours"] == "0.0"  # 18 x 1.5 s
    assert nums["demo/seq/S1-4/n"] == "36" and nums["demo/seq/S1-4/estar"] == "\\ensuremath{-14}"


def test_per_variant_cells_and_na_is_never_zero(demo):
    nums = pn.collect(demo)
    assert nums["demo/GA/S1-1/best"] == "\\ensuremath{-9}"
    assert nums["demo/GA/S1-1/mean"] == "\\ensuremath{-8.33}"
    assert nums["demo/ACO/S1-1/success"] == "3/3" and nums["demo/GA/S1-1/success"] == "1/3"
    assert nums["demo/PSO/S1-1/mean"] == "\\ensuremath{-6.50}"  # NA excluded from the mean
    assert nums["demo/PSO/S1-1/na"] == "1" and nums["demo/GA/S1-1/na"] == "0"


def test_all_na_cells_print_na(tmp_path):
    path = _experiment(tmp_path, "nana", [_row("GA", s, None) for s in range(2)] + [_row("ACO", s, -9) for s in range(2)],
                       {"GA": {}, "ACO": {}})
    nums = pn.collect(path)
    assert nums["nana/GA/S1-1/best"] == "NA" and nums["nana/GA/S1-1/mean"] == "NA"
    assert nums["nana/GA/S1-1/success"] == "0/2"


def test_resolved_params(demo):
    nums = pn.collect(demo)
    assert nums["demo/GA/param/pop_size"] == "100" and nums["demo/GA/param/strategy"] == "repair"
    assert nums["demo/ACO/param/rho"] == "0.1" and nums["demo/PSO/param/w"] == "0.7"


def test_friedman_ranks_and_pairs(demo):
    nums = pn.collect(demo)
    df = an.load_runs(demo)
    fr = an.friedman(df)
    assert nums["demo/rank/ACO"] == f"{fr.mean_ranks['ACO']:.2f}"
    assert nums["demo/friedman/stat"] == f"{fr.statistic:.2f}"
    tests = an.pairwise(df)
    assert nums["demo/pairs/total"] == str(len(tests))
    assert nums["demo/pairs/significant"] == str(int((tests["p_holm_global"] < 0.05).sum()))
    assert nums["demo/pair/GA/ACO/S1-4/a12"] == f"{tests.loc[('S1-4', 'GA', 'ACO'), 'a12']:.2f}"
    assert "demo/pair/GA/ACO/S1-4/p" in nums


def test_p_value_formatting():
    assert pn.format_p(0.0004) == "\\ensuremath{p<0.001}"
    assert pn.format_p(0.0123) == "\\ensuremath{p=0.012}"
    assert pn.format_p_exact(1.3e-5) == "\\ensuremath{p=1.3\\times 10^{-5}}"
    assert pn.format_p_exact(0.046) == "\\ensuremath{p=0.046}"


def test_sensitivity_experiment_gets_sensitivity_keys_not_all_pairs(tmp_path):
    rows = ([_row("GA-tuned", s, e) for s, e in enumerate([-9, -8, -8])]
            + [_row("GA-k5", s, e) for s, e in enumerate([-7, -7, -8])])
    nums = pn.collect(_experiment(tmp_path, "sensitivity", rows, {"GA-tuned": {}, "GA-k5": {}}))
    assert nums["sensitivity/sens/GA-k5/S1-1/delta"] == "\\ensuremath{+1.00}"  # -7.33 - (-8.33)
    assert "sensitivity/sens/GA-k5/S1-1/a12" in nums and "sensitivity/sens/GA-k5/S1-1/p" in nums
    assert not any("/pair/" in k for k in nums)


def test_render_is_a_deterministic_key_value_store(demo):
    nums = pn.collect(demo)
    tex = pn.render(nums)
    assert tex == pn.render(dict(reversed(list(nums.items()))))  # sorted, order-independent
    assert "\\newcommand{\\pf}[1]" in tex and "PackageError" in tex  # unknown key -> LaTeX error
    assert "\\expandafter\\def\\csname pf@demo/runs\\endcsname{18}" in tex
    assert len(re.findall(r"\\csname pf@", tex)) == len(nums) + 1  # entries + the lookup in \pf


def test_cli_writes_one_file_for_several_experiments(demo, tmp_path):
    out = tmp_path / "gen" / "numbers.tex"
    assert pn.main([str(demo), "--out", str(out)]) == 0
    assert "pf@demo/runs" in out.read_text(encoding="utf-8")


# ---------------------------------------------------------------- review run 42 ----

def test_string_params_are_latex_safe_and_none_is_skipped(tmp_path):
    rows = [_row("GA", s, -9) for s in range(2)] + [_row("ACO", s, -9) for s in range(2)]
    nums = pn.collect(_experiment(tmp_path, "esc", rows,
                                  {"GA": {"crossover": "two_point", "pm": None, "odd": "50%&#$~"}, "ACO": {}}))
    assert nums["esc/GA/param/crossover"] == "two\\_point"
    assert "esc/GA/param/pm" not in nums  # "use the default" has no number to quote
    assert nums["esc/GA/param/odd"] == "50\\%\\&\\#\\$\\textasciitilde{}"


def test_one_at_a_time_is_chosen_by_experiment_name_not_label_shape(tmp_path):
    rows = ([_row("GA-tuned", s, e) for s, e in enumerate([-9, -8, -8])]
            + [_row("GA-repair", s, e) for s, e in enumerate([-7, -7, -8])]
            + [_row("PSO-x", s, -7) for s in range(3)])
    nums = pn.collect(_experiment(tmp_path, "baselines", rows, {}))  # labels look one-at-a-time; it is not
    assert "baselines/pair/GA-tuned/GA-repair/S1-1/a12" in nums and not any("/sens/" in k for k in nums)


def test_sensitivity_experiment_has_no_friedman_keys(tmp_path):
    rows = [_row(v, s, -9 + (s + i) % 2) for i, v in enumerate(["GA-tuned", "GA-a", "GA-b"]) for s in range(3)]
    rows += [_row(v, s, -10, seq_id="S1-4", n=36, best_known=-14) for v in ["GA-tuned", "GA-a", "GA-b"]
             for s in range(3)]
    nums = pn.collect(_experiment(tmp_path, "sensitivity", rows, {}))
    assert not any("/friedman/" in k or "/rank/" in k for k in nums)
    assert "sensitivity/sens/GA-a/S1-4/a12" in nums


def test_p_value_edge_cases():
    assert pn.format_p(0.001) == "\\ensuremath{p=0.001}"
    assert pn.format_p_exact(0.0) == "\\ensuremath{p<10^{-16}}"
    assert pn.format_int(10_000) == "10\\,000" and pn.format_int(-1_234_567) == "-1\\,234\\,567"
    assert pn.format_int(9999) == "9999"


def test_experiment_without_meta_still_works(tmp_path):
    rows = [_row("GA", s, -9) for s in range(2)] + [_row("ACO", s, -8) for s in range(2)]
    path = _experiment(tmp_path, "nometa", rows, {})
    path.with_suffix(".meta.json").unlink()
    nums = pn.collect(path)
    assert nums["nometa/runs"] == "4" and "nometa/budget_c" not in nums


def test_merged_sensitivity_studies_are_one_at_a_time():
    # GWO's sensitivity runs are merged with the others into sensitivity_all (PRD v3 §7.6)
    assert {"sensitivity", "sensitivity_gwo", "sensitivity_all"} <= pn.ONE_AT_A_TIME
