"""Talk slides filled from the generated numbers (plan T6.2; spec PFOLD-DOM-019)."""

import pytest

from hpfold_tools import paper_numbers as pn
from hpfold_tools import talk as tk

NUMBERS = {
    "main_2d/runs": "990",
    "main_2d/budget_min": "10\\,000",
    "main_2d/ACO/S1-9/best": "\\ensuremath{-49}",
    "main_2d/friedman/p": "\\ensuremath{p=3.7\\times 10^{-4}}",
    "main_2d/pair/GA/ACO/S1-7/p": "\\ensuremath{p<0.001}",
    "sens/delta": "\\ensuremath{+2.80}",
    "main_2d/GA/param/crossover": "two\\_point",
    "odd": "50\\%\\&\\textasciitilde{}",
}


@pytest.mark.parametrize(("latex", "text"), [
    ("990", "990"),
    ("10\\,000", "10 000"),
    ("\\ensuremath{-49}", "−49"),
    ("\\ensuremath{p=3.7\\times 10^{-4}}", "p = 3.7 × 10⁻⁴"),
    ("\\ensuremath{p<0.001}", "p < 0.001"),
    ("\\ensuremath{+2.80}", "+2.80"),
    ("two\\_point", "two_point"),
    ("50\\%\\&\\textasciitilde{}", "50%&~"),
    ("NA", "NA"),
])
def test_latex_to_text(latex, text):
    assert tk.latex_to_text(latex) == text


def test_render_fills_and_escapes():
    html = tk.render("<p>{{pf:main_2d/ACO/S1-9/best}} of {{pf:main_2d/runs}}; {{pf:odd}}</p>", NUMBERS)
    assert html == "<p>−49 of 990; 50%&amp;~</p>"


def test_unknown_key_is_an_error():
    with pytest.raises(KeyError, match="main_2d/nope"):
        tk.render("{{pf:main_2d/nope}}", NUMBERS)


def test_malformed_placeholder_is_an_error():
    with pytest.raises(ValueError, match="placeholder"):
        tk.render("{{ pf:main_2d/runs }} and {{oops}}", NUMBERS)


def test_parse_numbers_round_trips_the_generated_store():
    tex = pn.render(NUMBERS)
    assert tk.parse_numbers(tex) == NUMBERS


def test_cli_writes_nothing_on_error(tmp_path):
    numbers = tmp_path / "numbers.tex"
    numbers.write_text(pn.render(NUMBERS), encoding="utf-8")
    template = tmp_path / "slides.template.html"
    out = tmp_path / "slides.html"
    template.write_text("<b>{{pf:main_2d/runs}}</b>", encoding="utf-8")
    assert tk.main(["--template", str(template), "--numbers", str(numbers), "--out", str(out)]) == 0
    assert out.read_text(encoding="utf-8") == "<b>990</b>"
    template.write_text("<b>{{pf:missing}}</b>", encoding="utf-8")
    assert tk.main(["--template", str(template), "--numbers", str(numbers), "--out", str(out)]) == 1
    assert out.read_text(encoding="utf-8") == "<b>990</b>"  # previous output kept


def _runs_csv(path, rows):
    import csv

    from hpfold_tools.experiments import COLUMNS

    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        for variant, seed, energy, moves in rows:
            writer.writerow({"experiment": "x", "variant": variant, "algorithm": variant, "dim": 2, "seq_id": "S1-1",
                             "n": 6, "seed": seed, "budget": 10000, "best_known": -2,
                             "best_energy": "" if energy is None else energy, "best_moves": moves or "",
                             "evaluations": 10, "evals_to_best": 5, "target_reached": False,
                             "runtime_s": 0.1, "params_hash": "h"})
    return path


def test_best_run_picks_lowest_energy_then_lowest_seed_and_skips_na(tmp_path):
    from hpfold_tools.analysis import load_runs

    df = load_runs(_runs_csv(tmp_path / "r.csv", [("ACO", 0, -1, "FFFF"), ("ACO", 3, -2, "LLRR"),
                                                  ("ACO", 1, -2, "RRLL"), ("ACO", 2, None, None),
                                                  ("GA", 0, -3, "LLLL")]))
    row = tk.best_run(df, "ACO", "S1-1")
    assert (int(row["seed"]), row["best_moves"]) == (1, "RRLL")
    with pytest.raises(ValueError, match="no valid run"):
        tk.best_run(df.assign(best_energy=df["best_energy"].where(df["variant"] != "ACO")), "ACO", "S1-1")


def test_fold_figures_are_written_from_the_results(tmp_path):
    csv_path = _runs_csv(tmp_path / "main.csv", [("ACO", 0, -2, "LLRR")])
    out = tk.fold_figure(csv_path, "ACO", "S1-1", "HPPHPH", tmp_path / "fig" / "fold.png")
    assert out.exists() and out.stat().st_size > 1000


def test_the_real_slides_render_with_the_real_numbers():
    from hpfold_tools.experiments import ROOT

    template = ROOT / "paper" / "talk" / "slides.template.html"
    numbers = ROOT / "paper" / "generated" / "numbers.tex"
    if not (template.exists() and numbers.exists()):
        pytest.skip("slides or generated numbers not present")
    page = tk.render(template.read_text(encoding="utf-8"), tk.parse_numbers(numbers.read_text(encoding="utf-8")))
    assert "{{" not in page and "\\ensuremath" not in page and "NA" not in page.split("<main", 1)[1]


# ---------------------------------------------------------------- review run 44 ----

@pytest.mark.parametrize("value", ["\\ensuremath{\\pm 3}", "\\ensuremath{x}y\\ensuremath{z}", "NA"])
def test_unconvertible_or_missing_values_are_refused(value):
    with pytest.raises(ValueError, match="k"):
        tk.render("{{pf:k}}", {"k": value})


def test_figures_are_not_drawn_when_the_page_cannot_be_rendered(tmp_path, monkeypatch):
    numbers = tmp_path / "numbers.tex"
    numbers.write_text(pn.render(NUMBERS), encoding="utf-8")
    template = tmp_path / "t.html"
    template.write_text("{{pf:missing}}", encoding="utf-8")
    drawn = []
    monkeypatch.setattr(tk, "draw_slide_figures", lambda *_a, **_k: drawn.append(True))
    assert tk.main(["--figures", "--template", str(template), "--numbers", str(numbers),
                    "--out", str(tmp_path / "s.html")]) == 1
    assert drawn == [] and not (tmp_path / "s.html").exists() and not list(tmp_path.glob("*.tmp"))


def test_negative_mantissa_and_exponent():
    assert tk.latex_to_text("\\ensuremath{-1.5\\times 10^{-4}}") == "−1.5 × 10⁻⁴"
