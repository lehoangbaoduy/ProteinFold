"""Merge experiments that were run under the same protocol (plan T2.7/T6.1; spec PFOLD-DATA-004).

The hybrid ACO-LS was run after the main 2D study, as its own experiment (`hybrid_2d`) on
exactly the main study's protocol. To compare it with GA, ACO and PSO in ONE table, one
figure and one family of tests, this module concatenates the result files into a new
experiment that every other tool (figures, tables, paper_numbers) reads like any other:

    python -m hpfold_tools.merge main_2d_ls results/main_2d.csv results/hybrid_2d.csv

It refuses, writing nothing, unless the sources really share the protocol:

* configs: the same lattice, instance set, number of seeds, seed offset, budget formula and
  early-stop rule; every source finished (`finished_at` in its meta);
* rows: every variant has exactly one run per (sequence, seed) of the full grid
  instances x [seed_offset, seed_offset + seeds) - no duplicates, nothing missing;
  per sequence the same n and best-known energy in every source, and each row's budget is
  B(n) = max(budget_min, ceil(budget_c * n^2));
* histories hold exactly one record per row, and each meta describes exactly its row variants;
* variant labels do not overlap between sources.

Rows and histories keep their source order and the CSV is written exactly like the runner's
(csv module defaults, CRLF), so the output is deterministic. All three files are written to
temporary names and then moved into place, so a failure never leaves a half-merged
experiment. The meta records each source's name, config hash, git commit and finish time.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import os
import sys
from pathlib import Path

from hpfold_tools.experiments import COLUMNS, ROOT

PROTOCOL_DEFAULTS = {"dim": None, "instances": None, "seeds": None, "seed_offset": 0, "budget_c": None,
                     "budget_min": None, "stop_at_best_known": None}
MIN_SOURCES = 2


class Source:
    def __init__(self, csv_path: Path) -> None:
        self.name = csv_path.stem
        with csv_path.open(newline="", encoding="utf-8") as f:
            self.rows = list(csv.DictReader(f))
        lines = csv_path.with_name(f"{self.name}.history.jsonl").read_text(encoding="utf-8").splitlines()
        self.history = [line for line in lines if line.strip()]
        self.meta = json.loads(csv_path.with_name(f"{self.name}.meta.json").read_text(encoding="utf-8"))

    @property
    def protocol(self) -> dict:
        config = self.meta["config"]
        found = {key: config.get(key, default) for key, default in PROTOCOL_DEFAULTS.items()}
        found["instances"] = sorted(found["instances"] or [])
        return found

    @property
    def variants(self) -> set[str]:
        return {row["variant"] for row in self.rows}


def _grid(protocol: dict) -> list[tuple[str, int]]:
    offset = protocol["seed_offset"]
    return sorted((seq, seed) for seq in protocol["instances"] for seed in range(offset, offset + protocol["seeds"]))


def _check_source(src: Source, protocol: dict, grid: list[tuple[str, int]]) -> dict[str, tuple[int, int]]:
    if not src.meta.get("finished_at"):
        raise ValueError(f"{src.name} has not finished (no finished_at in its meta)")
    if set(src.meta.get("variants", {})) != src.variants:
        raise ValueError(f"{src.name}: meta variants {sorted(src.meta.get('variants', {}))} "
                         f"do not match the row variants {sorted(src.variants)}")
    for variant in sorted(src.variants):
        keys = sorted((r["seq_id"], int(r["seed"])) for r in src.rows if r["variant"] == variant)
        if keys != grid:
            raise ValueError(f"{src.name}/{variant} does not cover the (sequence, seed) grid exactly once")
    targets: dict[str, tuple[int, int]] = {}
    for row in src.rows:
        n, best_known = int(row["n"]), int(row["best_known"])
        if targets.setdefault(row["seq_id"], (n, best_known)) != (n, best_known):
            raise ValueError(f"{src.name}: inconsistent n/best_known for {row['seq_id']}")
        expected = max(protocol["budget_min"], math.ceil(protocol["budget_c"] * n * n))
        if int(row["budget"]) != expected:
            raise ValueError(f"{src.name}: budget {row['budget']} for {row['seq_id']} is not B(n) = {expected}")
    history_keys = sorted((r["variant"], r["seq_id"], int(r["seed"])) for r in map(json.loads, src.history))
    row_keys = sorted((r["variant"], r["seq_id"], int(r["seed"])) for r in src.rows)
    if history_keys != row_keys:
        raise ValueError(f"{src.name}: history records do not match its rows one to one")
    return targets


def _check(name: str, sources: list[Source]) -> None:
    if len(sources) < MIN_SOURCES:
        raise ValueError(f"merging needs at least two source experiments, got {len(sources)}")
    if name in {s.name for s in sources}:
        raise ValueError(f"merged name {name!r} would overwrite one of its sources")
    protocol = sources[0].protocol
    grid = _grid(protocol)
    targets = None
    labels: set[str] = set()
    for src in sources:
        diff = sorted(k for k in protocol if protocol[k] != src.protocol[k])
        if diff:
            raise ValueError(f"protocol differs in {src.name}: {', '.join(diff)}")
        if src.variants & labels:
            raise ValueError(f"variant label(s) {sorted(src.variants & labels)} appear in more than one source")
        labels |= src.variants
        mine = _check_source(src, protocol, grid)
        if targets is not None and mine != targets:
            raise ValueError(f"{src.name}: n/best_known per sequence differ from {sources[0].name}")
        targets = mine


def _write_all(out: Path, name: str, contents: dict[str, str]) -> None:
    """Write every file to a temporary name first, then move them into place (meta last)."""
    temps = {suffix: out / f"{name}{suffix}.tmp" for suffix in contents}
    try:
        for suffix, text in contents.items():
            with temps[suffix].open("w", newline="", encoding="utf-8") as f:
                f.write(text)
        for suffix in contents:  # dict order: csv, history, meta
            os.replace(temps[suffix], out / f"{name}{suffix}")
    finally:
        for temp in temps.values():
            temp.unlink(missing_ok=True)


def merge(name: str, sources: list[str | Path], out_dir: str | Path) -> Path:
    loaded = [Source(Path(p)) for p in sources]
    _check(name, loaded)
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=COLUMNS)  # csv defaults (CRLF), exactly as the runner
    writer.writeheader()
    writer.writerows({**row, "experiment": name} for src in loaded for row in src.rows)
    meta = {
        "config": {**loaded[0].meta["config"], "name": name,
                   "variants": [v for src in loaded for v in src.meta["config"].get("variants", [])]},
        "variants": {label: spec for src in loaded for label, spec in src.meta["variants"].items()},
        "sources": [{"name": src.name, "config_hash": src.meta.get("config_hash"),
                     "git_commit": src.meta.get("git_commit"), "finished_at": src.meta.get("finished_at")}
                    for src in loaded],
    }
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    _write_all(out, name, {
        ".csv": buffer.getvalue(),
        ".history.jsonl": "".join(line + "\n" for src in loaded for line in src.history),
        ".meta.json": json.dumps(meta, indent=2, sort_keys=True) + "\n",
    })
    return out / f"{name}.csv"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Merge experiments run under the same protocol.")
    parser.add_argument("name", help="name of the merged experiment")
    parser.add_argument("sources", nargs="+", help="source experiment CSVs (results/<exp>.csv)")
    parser.add_argument("--out", help="output directory (default: results/)")
    args = parser.parse_args(argv)
    try:
        path = merge(args.name, args.sources, args.out or ROOT / "results")
    except (ValueError, KeyError, OSError) as exc:
        print(f"merge refused: {exc}", file=sys.stderr)
        return 1
    print(f"merged experiment written to {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
