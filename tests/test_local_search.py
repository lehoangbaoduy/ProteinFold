"""Pull-move local search (PFOLD-DOM-013, plan T2.7).

Pull moves (Lesh, Mitzenmacher & Whitesides 2003) are the standard local move set for the HP
model: a residue is moved to a free lattice site diagonal to it and the chain follows, so
every neighbour is again a valid self-avoiding fold.
"""

from __future__ import annotations

import itertools

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from hpfold.fitness import evaluate
from hpfold.folds import random_valid_fold
from hpfold.hp_model import decode, energy, fold_coords, is_valid
from hpfold.local_search import canonical_moves, local_search, pull_neighbors

S1_1 = "HPHPPHHPHPPHPHHPPHPH"


def _connected(coords) -> bool:
    return all(sum(abs(a - b) for a, b in zip(p, q, strict=True)) == 1 for p, q in itertools.pairwise(coords))


def _neighbors_of(moves: str, dim: int):
    return list(pull_neighbors(decode(moves), dim))


# ----------------------------------------------------------------- neighbours ----

def test_straight_chain_has_end_and_internal_neighbours():
    nbrs = _neighbors_of("FF", 2)  # 4 beads in a row
    assert nbrs
    assert all(len(c) == 4 and is_valid(c) and _connected(c) for c in nbrs)


@pytest.mark.parametrize("dim", [2, 3])
@settings(max_examples=60, deadline=None)
@given(n=st.integers(min_value=3, max_value=30), seed=st.integers(min_value=0, max_value=10_000))
def test_every_neighbour_is_a_valid_chain_of_the_same_length(dim, n, seed):
    moves = random_valid_fold(n, np.random.default_rng(seed), dim)
    coords = decode(moves)
    nbrs = list(pull_neighbors(coords, dim))
    assert nbrs, "every fold with n >= 3 has at least one pull move (an end move)"
    seen = set()
    for c in nbrs:
        assert len(c) == len(coords)
        assert is_valid(c)
        assert _connected(c)
        assert tuple(c) != tuple(coords)
        if dim == 2:
            assert all(z == 0 for _, _, z in c)
        seen.add(tuple(c))
    assert len(seen) == len(nbrs), "neighbours are listed once each"


def test_3d_has_more_neighbours_than_2d_for_the_same_fold():
    moves = "LRLRLRLRLR"
    assert len(_neighbors_of(moves, 3)) > len(_neighbors_of(moves, 2))


def test_a_pull_move_can_change_the_energy():
    """From the straight S1-1 chain (E = 0) some single pull move must create a contact."""
    coords = decode("F" * (len(S1_1) - 2))
    assert energy(S1_1, coords) == 0
    best = min(energy(S1_1, c) for c in pull_neighbors(coords, 2))
    assert best < 0


# ------------------------------------------------------------ canonical moves ----

@pytest.mark.parametrize("dim", [2, 3])
@settings(max_examples=60, deadline=None)
@given(n=st.integers(min_value=3, max_value=30), seed=st.integers(min_value=0, max_value=10_000))
def test_canonical_moves_is_the_inverse_of_decode(dim, n, seed):
    moves = random_valid_fold(n, np.random.default_rng(seed), dim)
    assert canonical_moves(decode(moves), dim) == moves


@pytest.mark.parametrize("dim", [2, 3])
@settings(max_examples=40, deadline=None)
@given(n=st.integers(min_value=4, max_value=25), seed=st.integers(min_value=0, max_value=10_000))
def test_canonical_moves_of_any_neighbour_keeps_energy_and_alphabet(dim, n, seed):
    sequence = "".join("HP"[(seed >> i) & 1] for i in range(n))
    moves = random_valid_fold(n, np.random.default_rng(seed), dim)
    for c in pull_neighbors(decode(moves), dim):
        encoded = canonical_moves(c, dim)
        assert len(encoded) == n - 2
        assert set(encoded) <= set("FLR" if dim == 2 else "FLRUD")
        assert energy(sequence, fold_coords(sequence, encoded)) == energy(sequence, c)


def test_canonical_moves_handles_rotated_and_translated_folds():
    # an L-shaped 2D chain starting at (5, 5) and heading -y
    coords = [(5, 5, 0), (5, 4, 0), (5, 3, 0), (6, 3, 0), (6, 2, 0)]
    assert canonical_moves(coords, 2) == "FLR"


# --------------------------------------------------------------- local search ----

class Counter:
    """Stand-in for a run's Evaluator: counts evaluations against a budget."""

    def __init__(self, sequence: str, dim: int, budget: int) -> None:
        self.sequence, self.dim, self.budget, self.used = sequence, dim, budget, 0

    def evaluate(self, moves: str):
        if self.used >= self.budget:
            raise RuntimeError("budget exhausted")
        self.used += 1
        return evaluate(self.sequence, moves, self.dim, "penalty", 2.0, None)

    def done(self) -> bool:
        return self.used >= self.budget


@pytest.mark.parametrize("dim", [2, 3])
def test_local_search_never_worsens_and_counts_every_evaluation(dim):
    rng = np.random.default_rng(1)
    for seed in range(5):
        start = random_valid_fold(len(S1_1), np.random.default_rng(seed), dim)
        start_energy = energy(S1_1, decode(start))
        counter = Counter(S1_1, dim, budget=10_000)
        r = local_search(S1_1, start, start_energy, dim, counter.evaluate, counter.done, max_evals=500, rng=rng)
        assert r.energy <= start_energy
        assert r.evaluations == counter.used <= 500
        assert is_valid(fold_coords(S1_1, r.moves))
        assert energy(S1_1, fold_coords(S1_1, r.moves)) == r.energy


def test_local_search_reaches_a_real_local_optimum():
    counter = Counter(S1_1, 2, budget=100_000)
    start = "F" * (len(S1_1) - 2)
    r = local_search(S1_1, start, 0, 2, counter.evaluate, counter.done, max_evals=100_000, rng=np.random.default_rng(3))
    assert r.local_optimum
    assert r.energy < 0
    # no pull neighbour of the result is better
    assert all(energy(S1_1, c) >= r.energy for c in pull_neighbors(decode(r.moves), 2))


def test_local_search_stops_at_max_evals_and_at_the_run_budget():
    start = "F" * (len(S1_1) - 2)
    capped = Counter(S1_1, 2, budget=100_000)
    r = local_search(S1_1, start, 0, 2, capped.evaluate, capped.done, max_evals=7, rng=np.random.default_rng(0))
    assert r.evaluations == capped.used == 7
    assert not r.local_optimum

    tight = Counter(S1_1, 2, budget=3)
    r = local_search(S1_1, start, 0, 2, tight.evaluate, tight.done, max_evals=1000, rng=np.random.default_rng(0))
    assert tight.used == 3  # never asks past the budget (evaluate would raise)
    assert not r.local_optimum


def test_local_search_is_reproducible_for_a_seed():
    start = "F" * (len(S1_1) - 2)
    runs = []
    for _ in range(2):
        c = Counter(S1_1, 3, budget=5000)
        runs.append(local_search(S1_1, start, 0, 3, c.evaluate, c.done, max_evals=2000, rng=np.random.default_rng(9)))
    assert runs[0] == runs[1]


def test_local_search_with_no_budget_left_returns_the_start():
    counter = Counter(S1_1, 2, budget=0)
    start = "F" * (len(S1_1) - 2)
    r = local_search(S1_1, start, 0, 2, counter.evaluate, counter.done, max_evals=10, rng=np.random.default_rng(0))
    assert (r.moves, r.energy, r.evaluations, r.local_optimum) == (start, 0, 0, False)


def test_edge_cases():
    with pytest.raises(ValueError):
        list(pull_neighbors(decode("F"), 4))
    assert list(pull_neighbors([(0, 0, 0), (1, 0, 0)], 2)) == []  # two beads: nothing to pull
    assert canonical_moves([(0, 0, 0)], 2) == ""
    with pytest.raises(ValueError):
        canonical_moves([(0, 0, 0), (0, 0, 1), (1, 0, 1)], 2)  # a z-bond cannot be rotated in-plane


# ------------------------------------------------------------ review run 37 ----

def _all_valid_folds(n: int, dim: int) -> set[str]:
    """Brute force: every self-avoiding fold of n beads (canonical move strings)."""
    alphabet = "FLR" if dim == 2 else "FLRUD"
    return {"".join(m) for m in itertools.product(alphabet, repeat=n - 2) if is_valid(decode("".join(m)))}


@pytest.mark.parametrize(("n", "dim"), [(5, 2), (6, 2), (7, 2), (5, 3), (6, 3)])
def test_pull_moves_reach_every_fold_from_a_straight_chain(n, dim):
    """Completeness: the pull-move graph is connected (Lesh et al. 2003), so a breadth-first
    search from the straight chain must find every valid fold of a small chain."""
    start = "F" * (n - 2)
    seen, frontier = {start}, [start]
    while frontier:
        nxt = []
        for moves in frontier:
            for c in pull_neighbors(decode(moves), dim):
                m = canonical_moves(c, dim)
                if m not in seen:
                    seen.add(m)
                    nxt.append(m)
        frontier = nxt
    # canonical_moves fixes the first bond only up to rotation about it, so compare shapes:
    # every brute-force fold must be congruent to some reached fold
    assert {_shape(m) for m in _all_valid_folds(n, dim)} == {_shape(m) for m in seen}


def _shape(moves: str) -> tuple:
    """A rotation-invariant fingerprint: the sorted pairwise Manhattan distances by index pair."""
    c = decode(moves)
    return tuple(sum(abs(a - b) for a, b in zip(c[i], c[j], strict=True)) for i in range(len(c)) for j in range(i + 1, len(c)))


def test_reverse_direction_pulls_are_generated():
    # straight 4-chain: pulling bead 3 (towards the end) to (2, 1) needs the reversed pull
    nbrs = set(_neighbors_of("FF", 2))
    assert ((0, 0, 0), (1, 0, 0), (2, 0, 0), (2, 1, 0)) in nbrs
    assert ((1, 1, 0), (1, 0, 0), (2, 0, 0), (3, 0, 0)) in nbrs


def test_3d_out_of_plane_pulls_are_generated():
    nbrs = set(_neighbors_of("FF", 3))
    assert ((1, 0, 1), (1, 0, 0), (2, 0, 0), (3, 0, 0)) in nbrs
    assert ((1, 0, -1), (1, 0, 0), (2, 0, 0), (3, 0, 0)) in nbrs


def test_simple_end_flip_is_generated():
    """An end residue may move to any free site next to its neighbour, including the site in
    line with the bond (no chain motion)."""
    coords = decode("L")  # (0,0) (1,0) (1,1)
    flipped = ((2, 0, 0), (1, 0, 0), (1, 1, 0))
    assert flipped in set(pull_neighbors(coords, 2))


@pytest.mark.parametrize("seed", range(5))
def test_canonical_moves_recovers_the_fold_under_every_rotation(seed):
    from hpfold.local_search import ROTATIONS_3D

    moves = random_valid_fold(12, np.random.default_rng(seed), 3)
    base = decode(moves)
    for m in ROTATIONS_3D:
        rotated = [tuple(sum(m[r][k] * p[k] for k in range(3)) + 7 for r in range(3)) for p in base]
        out = canonical_moves(rotated, 3, reference=moves)
        assert out == moves  # the labelling closest to the parent is the parent itself
        assert _shape(out) == _shape(moves)


def test_sideways_moves_cross_plateaus_and_never_worsen():
    start = "F" * (len(S1_1) - 2)
    strict, side = Counter(S1_1, 2, 100_000), Counter(S1_1, 2, 100_000)
    a = local_search(S1_1, start, 0, 2, strict.evaluate, strict.done, max_evals=5000, rng=np.random.default_rng(5))
    b = local_search(S1_1, start, 0, 2, side.evaluate, side.done, max_evals=5000, rng=np.random.default_rng(5), sideways=50)
    assert b.energy <= 0
    assert b.evaluations == side.used
    assert energy(S1_1, fold_coords(S1_1, b.moves)) == b.energy  # the best fold seen is returned
    assert b.evaluations > a.evaluations  # it kept walking after the strict search stopped


def test_zero_sideways_is_the_strict_search():
    start = "F" * (len(S1_1) - 2)
    c1, c2 = Counter(S1_1, 3, 100_000), Counter(S1_1, 3, 100_000)
    a = local_search(S1_1, start, 0, 3, c1.evaluate, c1.done, max_evals=3000, rng=np.random.default_rng(2))
    b = local_search(S1_1, start, 0, 3, c2.evaluate, c2.done, max_evals=3000, rng=np.random.default_rng(2), sideways=0)
    assert a == b
