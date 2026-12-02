"""Discrete Grey Wolf Optimizer (PRD v3 §5.3 GWO; spec PFOLD-DOM-029).

The shared rules (exact budget, seeds, cancel, frames, NA) are in test_algorithm_contract.py,
which covers every registered algorithm; this file tests what is specific to GWO.
"""

import numpy as np
import pytest

from hpfold.algorithms import ALGORITHMS, gwo

ALPHABET_2D = "FLR"


def test_registered_under_the_shared_interface():
    assert ALGORITHMS["GWO"] is gwo


def test_with_a_zero_every_gene_copies_a_leader():
    rng = np.random.default_rng(0)
    leaders = ["FFFFFF", "LLLLLL", "RRRRRR"]
    for _ in range(50):
        new = gwo.step_wolf("FLRFLR", leaders, 0.0, ALPHABET_2D, rng)
        assert all(g in {lead[i] for lead in leaders} for i, g in enumerate(new))


def test_with_a_below_one_genes_come_from_the_leader_or_the_wolf_itself():
    rng = np.random.default_rng(1)
    leaders = ["FFFFFFFF"] * 3
    own = "LLLLLLLL"
    seen = set()
    for _ in range(200):
        new = gwo.step_wolf(own, leaders, 0.6, ALPHABET_2D, rng)
        assert set(new) <= {"F", "L"}
        seen |= set(new)
    assert seen == {"F", "L"}  # both: copy with prob 1 - |A|, keep with prob |A|


def test_with_a_large_genes_move_away_from_the_leader():
    rng = np.random.default_rng(2)
    leaders = ["FFFFFFFF"] * 3
    for _ in range(50):
        new = gwo.step_wolf("FFFFFFFF", leaders, 1e9, ALPHABET_2D, rng)
        assert "F" not in new  # |A| >= 1 almost surely: a random move different from the leader's


def test_leaders_are_the_three_best_distinct_folds():
    v = True
    archive = gwo.update_leaders([], [("FLR", -2.0, v), ("FLR", -2.0, v), ("LLR", -1.0, v), ("RRF", -3.0, v), ("FFF", 0.0, v)])
    assert archive == [("RRF", -3.0, v), ("FLR", -2.0, v), ("LLR", -1.0, v)]
    archive = gwo.update_leaders(archive, [("LFL", -2.5, v)])
    assert archive == [("RRF", -3.0, v), ("LFL", -2.5, v), ("FLR", -2.0, v)]


def test_valid_folds_lead_before_colliding_ones_with_a_lower_penalised_fitness():
    archive = gwo.update_leaders([], [("FFF", -9.0, False), ("LLR", -2.0, True), ("RRF", -1.0, True)])
    assert [m for m, _, _ in archive] == ["LLR", "RRF", "FFF"]


def test_copy_and_explore_probabilities_follow_A():
    rng = np.random.default_rng(4)
    leaders = ["F" * 1000] * 3
    copied = np.mean([g == "F" for _ in range(20) for g in gwo.step_wolf("L" * 1000, leaders, 0.5, ALPHABET_2D, rng)])
    assert copied == pytest.approx(0.75, abs=0.02)  # |A| ~ U(0, 0.5): copy with mean probability 1 - 0.25
    away = np.mean([g != "F" for _ in range(20) for g in gwo.step_wolf("F" * 1000, leaders, 2.0, ALPHABET_2D, rng)])
    assert away == pytest.approx(0.5, abs=0.02)  # |A| ~ U(0, 2): moves away exactly when |A| >= 1


def test_a_pack_of_two_runs_with_an_exact_budget():
    result = gwo.run("HPHPPHHPHPPHPHHPPHPH", 2, params=gwo.Params(pack_size=2, strategy="repair"), seed=1, budget=3001)
    assert result.evaluations == 3001 and result.best_energy is not None


def test_leaders_stay_valid_under_a_weak_penalty():
    frames = []
    result = gwo.run("HPHPPHHPHPPHPHHPPHPH", 2, params=gwo.Params(strategy="penalty", penalty=0.0), seed=1, budget=5000,
                     on_progress=frames.append)
    assert result.best_energy is not None and result.best_energy <= -5  # colliding folds no longer pull the pack


def test_control_parameter_falls_linearly_to_zero():
    assert gwo.control(2.0, 0, 1000) == 2.0
    assert gwo.control(2.0, 500, 1000) == pytest.approx(1.0)
    assert gwo.control(2.0, 1000, 1000) == 0.0


@pytest.mark.parametrize("bad", [{"pack_size": 1}, {"a0": 0.0}, {"a0": -1.0}, {"strategy": "x"}, {"penalty": -1.0}])
def test_invalid_parameters_are_rejected(bad):
    with pytest.raises(ValueError):
        gwo.Params(**bad)


def test_frames_carry_the_pack_move_frequencies():
    frames = []
    gwo.run("HPHPPHHPHPPHPHHPPHPH", 2, params=gwo.Params(pack_size=10, strategy="repair"), seed=3, budget=200,
            on_progress=frames.append)
    assert frames
    matrix = np.asarray(frames[-1].matrix)
    assert matrix.shape == (18, 3)
    assert np.allclose(matrix.sum(axis=1), 1.0)


@pytest.mark.parametrize("dim", [2, 3])
def test_finds_good_folds_of_the_20mer(dim):
    result = gwo.run("HPHPPHHPHPPHPHHPPHPH", dim, params=gwo.Params(strategy="repair"), seed=1, budget=20_000)
    assert result.best_energy is not None
    assert result.best_energy <= (-7 if dim == 2 else -8)  # same bar as the Phase 2 exit check (E* = -9 in 2D)
