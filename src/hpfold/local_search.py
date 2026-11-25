"""Pull-move local search for the HP model (PFOLD-DOM-013, plan T2.7).

Pull moves (Lesh, Mitzenmacher & Whitesides, RECOMB 2003) are the standard local move set for
lattice HP folding; the 3D form is the same construction on the cubic lattice (as used by
Thachuk, Shmygelska & Hoos 2007). A pull of residue i towards the start of the chain:

* L is a free site next to residue i+1 and diagonal to residue i; C is the fourth corner of
  the unit square (i, i+1, L, C), so C is next to both L and residue i.
* Residue i moves to L. If residue i-1 already sits at C the move is complete; otherwise C must
  be free, residue i-1 moves to C, and each earlier residue j moves to the old position of
  residue j+2 until the chain is connected again.

The pull towards the end of the chain is the same move on the reversed chain. End moves place
the first two residues on two free adjacent sites next to the old first residue and pull the
rest after them; an end residue may also simply move to any free site next to its neighbour.
Every neighbour is checked to be a valid self-avoiding chain. (The neighbourhood is complete -
every fold of a small chain is reachable, see the tests - but not symmetric: some moves cannot
be undone by a single move.)

Local search is first-improvement hill climbing over these neighbours in random order, with an
optional number of sideways steps (equal energy) to cross the plateaus typical of the HP
landscape; it always returns the best fold it has seen. Every neighbour costs one evaluation
through the run's budget-counting evaluator, so a hybrid that uses local search spends exactly
the same budget as the other algorithms. Neighbours are valid by construction, so unlike GA or
PSO no evaluations are spent on invalid folds - a property of the method worth stating.
"""

from __future__ import annotations

import itertools
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass

import numpy as np

from hpfold.fitness import Evaluation
from hpfold.hp_model import Coord, decode, encode, is_valid

DIRECTIONS_2D: tuple[Coord, ...] = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0))
DIRECTIONS_3D: tuple[Coord, ...] = DIRECTIONS_2D + ((0, 0, 1), (0, 0, -1))

Matrix = tuple[Coord, Coord, Coord]


def _add(a: Coord, b: Coord) -> Coord:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _sub(a: Coord, b: Coord) -> Coord:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _adjacent(a: Coord, b: Coord) -> bool:
    return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2]) == 1


def _directions(dim: int) -> tuple[Coord, ...]:
    if dim == 2:
        return DIRECTIONS_2D
    if dim == 3:
        return DIRECTIONS_3D
    raise ValueError(f"dim must be 2 or 3, got {dim!r}")


# ------------------------------------------------------------------ pull moves ----

def _pulls_towards_start(pos: list[Coord], occupied: set[Coord], dirs: tuple[Coord, ...]) -> Iterator[list[Coord]]:
    n = len(pos)
    for i in range(n - 1):
        anchor = pos[i + 1]
        for d in dirs:
            site_l = _add(anchor, d)
            if site_l in occupied:
                continue
            delta = _sub(site_l, pos[i])
            if sum(abs(c) for c in delta) != 2 or 2 in (abs(c) for c in delta):
                continue  # L must be diagonal to residue i (not in line with it)
            new = list(pos)
            new[i] = site_l
            if i > 0:
                site_c = _add(pos[i], d)
                if site_c != pos[i - 1]:
                    if site_c in occupied:
                        continue
                    new[i - 1] = site_c
                    j = i - 2
                    while j >= 0 and not _adjacent(pos[j], new[j + 1]):
                        new[j] = pos[j + 2]
                        j -= 1
            yield new


def _end_moves_at_start(pos: list[Coord], occupied: set[Coord], dirs: tuple[Coord, ...]) -> Iterator[list[Coord]]:
    for d1 in dirs:
        site_b = _add(pos[0], d1)  # new residue 1, next to the old residue 0
        if site_b in occupied:
            continue
        for d2 in dirs:
            site_a = _add(site_b, d2)  # new residue 0
            if site_a in occupied or site_a == site_b:
                continue
            new = list(pos)
            new[0], new[1] = site_a, site_b
            j = 2
            while j < len(pos) and not _adjacent(pos[j], new[j - 1]):
                new[j] = pos[j - 2]
                j += 1
            yield new


def _end_flips(pos: list[Coord], occupied: set[Coord], dirs: tuple[Coord, ...]) -> Iterator[list[Coord]]:
    """Residue 0 moves to any free site next to residue 1 (no chain motion)."""
    for d in dirs:
        site = _add(pos[1], d)
        if site not in occupied:
            new = list(pos)
            new[0] = site
            yield new


def pull_neighbors(coords: Sequence[Sequence[int]], dim: int) -> Iterator[tuple[Coord, ...]]:
    """Every distinct valid conformation one pull move away from `coords` (3D tuples)."""
    dirs = _directions(dim)
    pos: list[Coord] = [(int(p[0]), int(p[1]), int(p[2]) if len(p) > 2 else 0) for p in coords]
    if len(pos) < 3:
        return
    occupied = set(pos)
    original = tuple(pos)
    seen: set[tuple[Coord, ...]] = {original}

    def candidates() -> Iterator[tuple[Coord, ...]]:
        rev = pos[::-1]
        for new in _pulls_towards_start(pos, occupied, dirs):
            yield tuple(new)
        for new in _pulls_towards_start(rev, occupied, dirs):
            yield tuple(new[::-1])
        for new in _end_moves_at_start(pos, occupied, dirs):
            yield tuple(new)
        for new in _end_moves_at_start(rev, occupied, dirs):
            yield tuple(new[::-1])
        for new in _end_flips(pos, occupied, dirs):
            yield tuple(new)
        for new in _end_flips(rev, occupied, dirs):
            yield tuple(new[::-1])

    for cand in candidates():
        if cand not in seen and is_valid(cand):
            seen.add(cand)
            yield cand


# ------------------------------------------------------------- canonical form ----

def _proper_rotations() -> tuple[Matrix, ...]:
    """The 24 rotation matrices of the cube (signed permutations with determinant +1),
    identity first."""
    out: list[Matrix] = []
    for perm in itertools.permutations(range(3)):
        for signs in itertools.product((1, -1), repeat=3):
            rows = []
            for r in range(3):
                row = [0, 0, 0]
                row[perm[r]] = signs[r]
                rows.append((row[0], row[1], row[2]))
            m: Matrix = (rows[0], rows[1], rows[2])
            if round(float(np.linalg.det(np.array(m)))) == 1:
                out.append(m)
    out.sort(key=lambda m: m != ((1, 0, 0), (0, 1, 0), (0, 0, 1)))  # identity first
    return tuple(out)


ROTATIONS_3D = _proper_rotations()
ROTATIONS_2D = tuple(m for m in ROTATIONS_3D if m[2] == (0, 0, 1))  # rotations about z only


def _apply(m: Matrix, v: Coord) -> Coord:
    return (
        m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
        m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
        m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    )


def _hamming(a: str, b: str) -> int:
    return sum(x != y for x, y in zip(a, b, strict=False)) + abs(len(a) - len(b))


def canonical_moves(coords: Sequence[Sequence[int]], dim: int, reference: str | None = None) -> str:
    """Relative moves of a fold given by coordinates: translate bead 0 to the origin and rotate
    the first bond onto +x (rotating only about z in 2D), then encode. Inverse of decode.

    In 3D four rotations put the first bond on +x (any rotation about x); they encode the same
    shape with different U/D/L/R labels. Without `reference` the identity is preferred; with a
    `reference` move string (the parent fold in local search) the labelling closest to it is
    chosen, so the ant that deposits pheromone keeps the parent's labels.
    """
    pts: list[Coord] = [(int(p[0]), int(p[1]), int(p[2]) if len(p) > 2 else 0) for p in coords]
    if len(pts) < 2:
        return ""
    origin = pts[0]
    rel = [_sub(p, origin) for p in pts]
    rotations = ROTATIONS_2D if dim == 2 else ROTATIONS_3D
    fitting = [m for m in rotations if _apply(m, rel[1]) == (1, 0, 0)]
    if not fitting:
        raise ValueError("the first bond is not a unit lattice step in the chosen dimension")
    unmoved_start = origin == (0, 0, 0) and pts[1] == (1, 0, 0)
    if reference is None or len(fitting) == 1 or unmoved_start:
        return encode([_apply(fitting[0], p) for p in rel])  # identity first when it fits
    encodings = [encode([_apply(m, p) for p in rel]) for m in fitting]
    return min(encodings, key=lambda e: _hamming(e, reference))


# ---------------------------------------------------------------- local search ----

@dataclass(frozen=True)
class LocalSearchResult:
    moves: str
    energy: int
    evaluations: int
    local_optimum: bool  # True: no pull neighbour is better (the scan finished)


def local_search(
    sequence: str,
    moves: str,
    start_energy: int,
    dim: int,
    evaluate: Callable[[str], Evaluation],
    done: Callable[[], bool],
    max_evals: int,
    rng: np.random.Generator,
    sideways: int = 0,
) -> LocalSearchResult:
    """First-improvement hill climbing from a valid fold with known energy `start_energy`.

    `sideways` > 0 also accepts equal-energy neighbours, up to that many in a row (the count
    resets on every improvement). The best fold seen is returned, so the energy never worsens.
    Stops at a local optimum (a full scan finds no better and no allowed sideways move), after
    `max_evals` evaluations, or as soon as `done()` (budget spent or target reached) - it never
    calls `evaluate` once `done()` is true.
    """
    current, current_energy, used, side = moves, start_energy, 0, 0
    best, best_energy = moves, start_energy
    while True:
        neighbours = list(pull_neighbors(decode(current)[: len(sequence)], dim))
        moved = False
        for k in rng.permutation(len(neighbours)):
            if used >= max_evals or done():
                return LocalSearchResult(best, best_energy, used, False)
            ev = evaluate(canonical_moves(neighbours[int(k)], dim, reference=current))
            used += 1
            if not ev.valid:
                continue
            if ev.energy < current_energy:
                current, current_energy, side, moved = ev.moves, ev.energy, 0, True
            elif ev.energy == current_energy and side < sideways:
                current, side, moved = ev.moves, side + 1, True
            if moved:
                if current_energy < best_energy:
                    best, best_energy = current, current_energy
                break
        if not moved:
            return LocalSearchResult(best, best_energy, used, True)
