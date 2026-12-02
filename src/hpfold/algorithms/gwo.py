"""Discrete Grey Wolf Optimizer (PRD v3 §5.3 GWO; spec PFOLD-DOM-029).

After Mirjalili, Mirjalili & Lewis (2014). The original is continuous: every wolf moves to the
average of three positions X_k = X_leader - A * |C * X_leader - X| guided by the three best wolves
(alpha, beta, delta), with A = a * (2 r - 1) and a falling linearly from 2 to 0, so |A| > 1 early
on (wolves move away from the leaders: exploration) and |A| < 1 later (they close in: exploitation).

Discrete adaptation for relative-move strings, one decision per gene:
  * a leader L is drawn uniformly from alpha, beta, delta (the average of three leader-guided
    proposals becomes a random choice between them);
  * A = a * (2 r - 1);
  * |A| >= 1: the gene becomes a random move different from L's (move away from the prey);
  * |A| <  1: the gene copies L's move with probability 1 - |A| and keeps the wolf's own move
    otherwise (the step towards the leader shrinks with |A|).
The coefficient C is not used. Leaders are the three best distinct folds found so far (elitist).

Init       : random self-avoiding folds.
Constraint : penalty (fitness = E + lambda * collisions) or Lamarckian repair, as for GA and PSO.
Budget     : one fitness evaluation per wolf per iteration; a = a0 * (1 - evaluations / budget).
Frames     : the pack's move-frequency matrix (like the GA's population).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

from hpfold.algorithms.base import (
    ProgressFn,
    RunContext,
    RunResult,
    StopFn,
    frequency_matrix,
)
from hpfold.fitness import DEFAULT_PENALTY, STRATEGIES
from hpfold.folds import random_valid_fold

DEFAULT_BUDGET = 100_000
_OTHERS = {a: {m: [x for x in a if x != m] for m in a} for a in ("FLR", "FLRUD")}  # moves other than m
LEADERS = 3  # alpha, beta, delta


@dataclass(frozen=True)
class Params:
    pack_size: int = 30
    a0: float = 2.0
    strategy: str = "penalty"
    penalty: float = DEFAULT_PENALTY

    def __post_init__(self) -> None:
        if self.pack_size < 2:
            raise ValueError("pack_size must be >= 2")
        if not self.a0 > 0:
            raise ValueError("a0 must be > 0")
        if self.strategy not in STRATEGIES:
            raise ValueError(f"strategy must be one of {STRATEGIES}")
        if self.penalty < 0:
            raise ValueError("penalty must be >= 0")


def control(a0: float, evaluations: int, budget: int) -> float:
    """The control parameter a: a0 at the start, falling linearly to 0 at the end of the budget."""
    return max(0.0, a0 * (1.0 - evaluations / budget))


Leader = tuple[str, float, bool]  # moves, fitness, valid


def update_leaders(archive: list[Leader], candidates: list[Leader]) -> list[Leader]:
    """The three best distinct folds among the archive and the candidates: valid folds before
    colliding ones (with the penalty strategy a colliding fold can have the lowest fitness), then
    lowest fitness; ties keep the earlier fold, so the result is deterministic."""
    best: dict[str, Leader] = {}
    for leader in [*archive, *candidates]:
        kept = best.get(leader[0])
        if kept is None or (not leader[2], leader[1]) < (not kept[2], kept[1]):
            best[leader[0]] = leader
    ranked = sorted(best.values(), key=lambda item: (not item[2], item[1]))  # stable: insertion order breaks ties
    return ranked[:LEADERS]


def step_wolf(wolf: str, leaders: list[str], a: float, alphabet: str, rng: np.random.Generator) -> str:
    """One discrete GWO move of one wolf (see the module docstring). `leaders` holds one to three
    folds; the leader of each gene is drawn uniformly from those given."""
    length = len(wolf)
    if length == 0:
        return wolf
    pick = rng.integers(len(leaders), size=length)
    big_a = np.abs(a * (2.0 * rng.random(length) - 1.0))
    copy = rng.random(length) < 1.0 - big_a
    away = rng.integers(len(alphabet) - 1, size=length)
    out = []
    for i in range(length):
        target = leaders[int(pick[i])][i]
        if big_a[i] >= 1.0:
            out.append(_OTHERS[alphabet][target][int(away[i])])
        elif copy[i]:
            out.append(target)
        else:
            out.append(wolf[i])
    return "".join(out)


def run(
    sequence: str,
    dim: int,
    params: Params | None = None,
    seed: int = 0,
    budget: int = DEFAULT_BUDGET,
    target: int | None = None,
    on_progress: ProgressFn | None = None,
    should_stop: StopFn | None = None,
) -> RunResult:
    p = params or Params()
    ctx = RunContext("GWO", sequence, dim, asdict(p), seed, budget, target,
                     on_progress, should_stop, p.strategy, p.penalty)
    if ctx.trivial:
        return ctx.run_trivial()
    if ctx.stop_requested():  # cancel is checked before every iteration, including the first
        return ctx.result()

    pack: list[str] = []
    fit: list[float] = []
    valid: list[bool] = []
    while len(pack) < p.pack_size and not ctx.done:
        ev = ctx.evaluate(random_valid_fold(ctx.n, ctx.rng, dim))
        pack.append(ev.moves)
        fit.append(ev.fitness)
        valid.append(ev.valid)
    leaders = update_leaders([], list(zip(pack, fit, valid, strict=True)))
    if pack:
        _record(ctx, pack, fit, valid)

    while not ctx.done and not ctx.stop_requested():
        a = control(p.a0, ctx.evaluator.evaluations, ctx.evaluator.budget)  # once per iteration
        guides = [moves for moves, _, _ in leaders]  # one to three distinct leaders, drawn uniformly
        new_pack, new_fit, new_valid = [], [], []
        for wolf in pack:
            if ctx.done:
                break
            ev = ctx.evaluate(step_wolf(wolf, guides, a, ctx.alphabet, ctx.rng))
            new_pack.append(ev.moves)  # repaired moves are written back (Lamarckian)
            new_fit.append(ev.fitness)
            new_valid.append(ev.valid)
        # wolves not moved because the budget ran out keep their place in the pack
        pack = new_pack + pack[len(new_pack):]
        fit = new_fit + fit[len(new_fit):]
        valid = new_valid + valid[len(new_valid):]
        leaders = update_leaders(leaders, list(zip(new_pack, new_fit, new_valid, strict=True)))
        _record(ctx, pack, fit, valid)
    return ctx.result()


def _record(ctx: RunContext, pack: list[str], fit: list[float], valid: list[bool]) -> None:
    """Emit a frame; its current-best fold is the fittest VALID wolf when any is valid."""
    masked = np.where(np.asarray(valid), np.asarray(fit, dtype=float), np.inf)
    index = int(np.argmin(masked)) if any(valid) else int(np.argmin(fit))
    ctx.record(pack[index], frequency_matrix(pack, ctx.alphabet))
