"""Paper source checks that do not need a LaTeX install (plan T6.1; PRD §14).

Every number in paper/main.tex is a \\pf{key} lookup into paper/generated/numbers.tex, every table
an \\input of a generated file and every figure a generated PDF. These tests catch a stale or
renamed key, a missing table or figure, an unknown citation and a hand-typed result before
anyone runs LaTeX.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PAPER = ROOT / "paper"
MAIN = PAPER / "main.tex"

pytestmark = pytest.mark.skipif(not MAIN.exists(), reason="paper/main.tex not written yet")


def _source() -> str:
    text = MAIN.read_text(encoding="utf-8")
    return "\n".join(line.split("%", 1)[0] if not line.lstrip().startswith("%") else "" for line in text.splitlines())


def _keys() -> set[str]:
    numbers = (PAPER / "generated" / "numbers.tex").read_text(encoding="utf-8")
    return set(re.findall(r"\\csname pf@(.+?)\\endcsname\{", numbers))


def _expand_budget_macro(text: str) -> str:
    # \budget{exp} expands to \pf{exp/budget_min} and \pf{exp/budget_c}
    return re.sub(r"\\budget\{([^}]+)\}", r"\\pf{\1/budget_min}\\pf{\1/budget_c}", text)


def test_every_number_key_exists():
    used = set(re.findall(r"\\pf\{([^}]+)\}", _expand_budget_macro(_source())))
    used.discard("#1/budget_min")
    used.discard("#1/budget_c")
    assert used, "the paper quotes no generated numbers"
    missing = sorted(used - _keys())
    assert not missing, f"unknown \\pf keys (regenerate numbers or fix the text): {missing}"


def test_every_input_and_figure_exists():
    text = _source()
    for path in re.findall(r"\\input\{([^}]+)\}", text):
        target = PAPER / (path if path.endswith(".tex") else f"{path}.tex")
        assert target.exists(), f"missing \\input file {target}"
    figures = re.findall(r"\\includegraphics(?:\[[^]]*\])?\{([^}]+)\}", text)
    assert figures
    search = [ROOT / "results" / "figures", PAPER / "figures"]  # \graphicspath: generated plots, web screenshots
    for fig in figures:
        assert any((d / fig).exists() for d in search), f"missing figure {fig}"


def test_every_citation_is_in_the_bibliography():
    bib = (PAPER / "refs.bib").read_text(encoding="utf-8")
    keys = set(re.findall(r"@\w+\{([^,]+),", bib))
    cited = {k.strip() for group in re.findall(r"\\cite\{([^}]+)\}", _source()) for k in group.split(",")}
    assert cited and not sorted(cited - keys), sorted(cited - keys)


def test_labels_and_refs_match():
    text = _source()
    labels = set(re.findall(r"\\label\{([^}]+)\}", text))
    refs = set(re.findall(r"\\ref\{([^}]+)\}", text))
    assert refs <= labels, sorted(refs - labels)


def test_no_hand_typed_energies_or_p_values_in_the_prose():
    """Negative energies and p-values must come from \\pf, not be typed (PRD: every number by script)."""
    text = _source()
    body = text[text.index("\\begin{document}"):]
    assert not re.findall(r"(?<![\\\w{])-\d+(?![\w}])", body.replace("$-$", "")), "typed negative energy"
    typed = [m for m in re.findall(r"p\s*[=<]\s*0?\.\d+", body) if m.replace(" ", "") != "p<0.05"]
    assert not typed, f"typed p-value (the significance level p<0.05 is a convention, allowed): {typed}"
