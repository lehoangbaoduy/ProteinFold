"""Hybrid ACO-LS: ant colony optimization plus pull-move local search (PFOLD-DOM-013, T2.7).

Each iteration: the colony is built exactly as in plain ACO (aco.py); then the `ls_ants` best
ants are improved by first-improvement pull-move local search (local_search.py, at most
`ls_max_evals` evaluations each); then the MMAS pheromone update uses the improved colony.
This follows the structure of Shmygelska & Hoos (2005), whose ACO also applies local search to
the constructed ants; our pheromone model and construction remain the ones described in aco.py.

Every local-search evaluation goes through the run's Evaluator, so ACO-LS spends exactly the
same budget as GA, ACO and PSO. With ls_ants = 0 it reproduces plain ACO exactly.
"""

from __future__ import annotations

import numbers
from dataclasses import asdict, dataclass

import numpy as np

from hpfold.algorithms import aco
from hpfold.algorithms.base import (
    ProgressFn,
    RunContext,
    RunResult,
    StopFn,
    frequency_matrix,
)
from hpfold.local_search import local_search

NAME = "ACO-LS"
DEFAULT_BUDGET = aco.DEFAULT_BUDGET


@dataclass(frozen=True)
class Params(aco.Params):
    ls_ants: int = 1  # best ants per iteration that get local search
    ls_max_evals: int = 500  # evaluations allowed per local search
    ls_sideways: int = 0  # equal-energy steps allowed in a row (0 = strict hill climbing)

    def __post_init__(self) -> None:
        super().__post_init__()
        if isinstance(self.ls_sideways, bool) or not isinstance(self.ls_sideways, numbers.Integral) or self.ls_sideways < 0:
            raise ValueError("ls_sideways must be an integer >= 0")
        for name in ("ls_ants", "ls_max_evals"):
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, numbers.Integral):
                raise ValueError(f"{name} must be an integer")  # noqa: TRY004 - contract: invalid params -> ValueError
        if self.ls_ants < 0:
            raise ValueError("ls_ants must be >= 0")
        if self.ls_max_evals < 1:
            raise ValueError("ls_max_evals must be >= 1")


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
    ctx = RunContext(NAME, sequence, dim, asdict(p), seed, budget, target, on_progress, should_stop)
    if ctx.trivial:
        return ctx.run_trivial()

    tau = np.full((ctx.n - 2, len(ctx.alphabet)), p.tau0)
    global_best: tuple[str, int] | None = None
    restarts = fallbacks = ls_evals = ls_improvements = ls_optima = 0
    while not ctx.done and not ctx.stop_requested():
        colony: list[tuple[str, int]] = []
        bias = aco.heuristic_table(p)
        for _ in range(p.n_ants):
            if ctx.done:
                break
            ant = aco.construct_ant(sequence, tau, p, ctx.alphabet, ctx.rng, bias)
            restarts += ant.restarts
            fallbacks += int(ant.fallback)
            ev = ctx.evaluate(ant.moves)
            colony.append((ev.moves, ev.energy))

        # local search on the best ants (stable order: ties keep construction order)
        for k in sorted(range(len(colony)), key=lambda i: colony[i][1])[: p.ls_ants]:
            if ctx.done:
                break
            moves, energy = colony[k]
            found = local_search(sequence, moves, energy, dim, ctx.evaluate, lambda: ctx.done, p.ls_max_evals, ctx.rng,
                                 sideways=p.ls_sideways)
            ls_evals += found.evaluations
            ls_improvements += int(found.energy < energy)
            ls_optima += int(found.local_optimum)
            colony[k] = (found.moves, found.energy)

        iteration_best = min(colony, key=lambda a: a[1])
        if global_best is None or iteration_best[1] < global_best[1]:
            global_best = iteration_best
        tau = aco.update_pheromone(tau, aco.deposits(p, iteration_best, global_best), p, ctx.alphabet)
        ctx.record(iteration_best[0], aco.choice_matrix(tau, p.alpha),
                   diversity_matrix=frequency_matrix([m for m, _ in colony], ctx.alphabet))
    ctx.stats.update(restarts=restarts, fallbacks=fallbacks, ls_evals=ls_evals,
                     ls_improvements=ls_improvements, ls_local_optima=ls_optima)
    return ctx.result()
