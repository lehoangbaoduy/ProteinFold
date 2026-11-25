"""Hybrid ACO-LS: ACO plus pull-move local search (PFOLD-DOM-013, plan T2.7).

The shared run() contract (budget, NA, seeding, frames, cancel) is checked for ACO-LS by
tests/test_algorithm_contract.py, which runs over every registered algorithm.
"""

from __future__ import annotations

import json
from dataclasses import asdict, fields
from pathlib import Path

import pytest

from hpfold.algorithms import ALGORITHMS, aco, hybrid

_BENCH = {b["id"]: b for b in json.loads((Path(__file__).parents[1] / "data" / "benchmarks.json").read_text())["instances"]}
S1_1 = _BENCH["S1-1"]["sequence"]
S1_4 = _BENCH["S1-4"]["sequence"]  # n = 36


def test_registered_under_its_own_name():
    assert ALGORITHMS["ACO-LS"] is hybrid
    assert hybrid.run(S1_1, 2, budget=200, seed=1).algorithm == "ACO-LS"


def test_params_extend_aco_with_local_search_settings():
    names = {f.name for f in fields(hybrid.Params)}
    assert {f.name for f in fields(aco.Params)} <= names
    assert {"ls_ants", "ls_max_evals"} <= names
    p = hybrid.Params()
    assert p.ls_ants >= 1 and p.ls_max_evals >= 1


@pytest.mark.parametrize("bad", [{"ls_ants": -1}, {"ls_max_evals": 0}, {"ls_ants": 1.5}, {"ls_max_evals": True}, {"rho": 0.0}])
def test_invalid_params_are_rejected(bad):
    with pytest.raises(ValueError):
        hybrid.Params(**bad)


@pytest.mark.parametrize("dim", [2, 3])
def test_without_local_search_it_is_exactly_aco(dim):
    base = {f.name: getattr(aco.Params(), f.name) for f in fields(aco.Params)}
    plain = aco.run(S1_1, dim, params=aco.Params(**base), seed=4, budget=3000)
    mixed = hybrid.run(S1_1, dim, params=hybrid.Params(**base, ls_ants=0), seed=4, budget=3000)
    assert (mixed.best_energy, mixed.best_moves, mixed.evaluations, mixed.evals_to_best) == (
        plain.best_energy, plain.best_moves, plain.evaluations, plain.evals_to_best)
    assert mixed.history == plain.history


def test_local_search_is_used_and_counted_in_the_budget():
    r = hybrid.run(S1_4, 2, params=hybrid.Params(ls_ants=2, ls_max_evals=300), seed=2, budget=6000)
    assert r.evaluations == 6000
    assert r.stats["ls_evals"] > 0
    assert r.stats["ls_improvements"] > 0
    assert r.stats["ls_evals"] < r.evaluations  # construction still gets evaluations too


def test_params_are_reported_in_the_result():
    p = hybrid.Params(ls_ants=3, ls_max_evals=50)
    assert hybrid.run(S1_1, 2, params=p, seed=0, budget=500).params == asdict(p)


def test_reaches_the_best_known_energy_on_s1_1():
    """A sanity check, not a benchmark: ACO-LS finds E* = -9 on the 20-mer within 10k evaluations."""
    r = hybrid.run(S1_1, 2, seed=0, budget=10_000, target=-9)
    assert r.best_energy == -9
    assert r.target_reached


def test_sideways_setting_is_validated_and_defaults_to_strict():
    assert hybrid.Params().ls_sideways == 0
    with pytest.raises(ValueError):
        hybrid.Params(ls_sideways=-1)
    with pytest.raises(ValueError):
        hybrid.Params(ls_sideways=2.5)
    r = hybrid.run(S1_4, 2, params=hybrid.Params(ls_sideways=50, ls_max_evals=500), seed=3, budget=4000)
    assert r.evaluations == 4000
