"""Merging experiments run under one protocol (plan T2.7/T6.1; spec PFOLD-DATA-004)."""

import csv
import json

import pytest

from hpfold_tools import merge as mg
from hpfold_tools.analysis import load_runs
from hpfold_tools.experiments import COLUMNS

CONFIG = {"dim": 2, "instances": ["S1-1", "S1-4"], "seeds": 2, "budget_c": 20, "budget_min": 10000,
          "stop_at_best_known": True}


def _source(root, name, variant, config=None, seeds=(0, 1), energy=-9, budget=None):
    config = {**CONFIG, **(config or {}), "name": name}
    rows, history = [], []
    for seq_id, n, estar in (("S1-1", 20, -9), ("S1-4", 36, -14)):
        for seed in seeds:
            rows.append({"experiment": name, "variant": variant, "algorithm": variant, "dim": 2, "seq_id": seq_id,
                         "n": n, "seed": seed, "budget": budget or max(10000, 20 * n * n), "best_known": estar, "best_energy": energy,
                         "best_moves": "F" * (n - 2), "evaluations": 100, "evals_to_best": 50,
                         "target_reached": energy <= estar, "runtime_s": 0.5, "params_hash": "h"})
            history.append({"variant": variant, "seq_id": seq_id, "seed": seed, "history": [[0, None], [50, energy]]})
    with (root / f"{name}.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    (root / f"{name}.history.jsonl").write_text("".join(json.dumps(h) + "\n" for h in history), encoding="utf-8")
    meta = {"config": {**config, "variants": [{"label": variant, "algorithm": variant, "params": {}}]},
            "config_hash": f"hash-{name}", "git_commit": "abc1234", "finished_at": "t1", "variants": {variant: {"algorithm": variant, "params": {"p": 1}}}}
    (root / f"{name}.meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return root / f"{name}.csv"


@pytest.fixture
def pair(tmp_path):
    return _source(tmp_path, "base", "ACO"), _source(tmp_path, "extra", "ACO-LS", energy=-10)


def test_merge_concatenates_rows_histories_and_variants(pair, tmp_path):
    out = mg.merge("both", pair, tmp_path)
    df = load_runs(out)
    assert len(df) == 8 and set(df["variant"]) == {"ACO", "ACO-LS"}
    assert set(df["experiment"]) == {"both"}
    lines = (tmp_path / "both.history.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 8 and {json.loads(x)["variant"] for x in lines} == {"ACO", "ACO-LS"}
    meta = json.loads((tmp_path / "both.meta.json").read_text(encoding="utf-8"))
    assert meta["config"]["name"] == "both" and meta["config"]["budget_c"] == 20
    assert [v["label"] for v in meta["config"]["variants"]] == ["ACO", "ACO-LS"]
    assert set(meta["variants"]) == {"ACO", "ACO-LS"}
    assert [(s["name"], s["config_hash"]) for s in meta["sources"]] == [("base", "hash-base"),
                                                                        ("extra", "hash-extra")]


def test_merge_is_deterministic(pair, tmp_path):
    mg.merge("one", pair, tmp_path)
    mg.merge("two", pair, tmp_path)
    for suffix in (".csv", ".history.jsonl"):
        a = (tmp_path / f"one{suffix}").read_text(encoding="utf-8").replace("one", "X")
        b = (tmp_path / f"two{suffix}").read_text(encoding="utf-8").replace("two", "X")
        assert a == b


@pytest.mark.parametrize("change", [{"budget_c": 10}, {"budget_min": 5000}, {"seeds": 3}, {"dim": 3},
                                    {"stop_at_best_known": False}, {"seed_offset": 1000},
                                    {"instances": ["S1-1", "S1-5"]}])
def test_protocol_mismatch_is_refused_and_nothing_is_written(tmp_path, change):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS", config=change)
    with pytest.raises(ValueError, match="protocol"):
        mg.merge("bad", [a, b], tmp_path)
    assert not any(tmp_path.glob("bad.*"))


def test_different_seeds_or_budgets_in_the_rows_are_refused(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS", seeds=(0, 5))
    with pytest.raises(ValueError, match="seed"):
        mg.merge("bad", [a, b], tmp_path)
    c = _source(tmp_path, "other", "ACO-LS", budget=20000)
    with pytest.raises(ValueError, match="budget"):
        mg.merge("bad", [a, c], tmp_path)


def test_overlapping_variant_labels_are_refused(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO")
    with pytest.raises(ValueError, match="variant"):
        mg.merge("bad", [a, b], tmp_path)


def test_needs_two_sources_and_a_new_name(pair, tmp_path):
    with pytest.raises(ValueError, match="two"):
        mg.merge("solo", pair[:1], tmp_path)
    with pytest.raises(ValueError, match="name"):
        mg.merge("base", pair, tmp_path)  # would overwrite a source


def test_cli(pair, tmp_path):
    assert mg.main(["cli", *map(str, pair), "--out", str(tmp_path)]) == 0
    assert (tmp_path / "cli.csv").exists()


# ---------------------------------------------------------------- review run 43 ----

def _rewrite_rows(path, mutate):
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(mutate(rows))


def _nothing_written(tmp_path):
    return not any(tmp_path.glob("bad.*"))


def test_duplicate_rows_are_refused(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    _rewrite_rows(b, lambda rows: [*rows, rows[0]])
    with pytest.raises(ValueError, match="grid"):
        mg.merge("bad", [a, b], tmp_path)
    assert _nothing_written(tmp_path)


def test_every_variant_must_cover_the_full_grid(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    _rewrite_rows(b, lambda rows: rows[:-1])  # one (sequence, seed) missing for ACO-LS
    with pytest.raises(ValueError, match="grid"):
        mg.merge("bad", [a, b], tmp_path)


def test_different_n_or_best_known_is_refused(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    _rewrite_rows(b, lambda rows: [{**r, "best_known": -15} if r["seq_id"] == "S1-4" else r for r in rows])
    with pytest.raises(ValueError, match="best_known"):
        mg.merge("bad", [a, b], tmp_path)


def test_budget_must_follow_the_formula(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    assert mg.merge("ok", [a, b], tmp_path).exists()  # S1-1: 10 000; S1-4: 20 * 36^2 = 25 920
    _rewrite_rows(a, lambda rows: [{**r, "budget": 10000} for r in rows])
    _rewrite_rows(b, lambda rows: [{**r, "budget": 10000} for r in rows])  # consistent, but not B(n)
    with pytest.raises(ValueError, match="budget"):
        mg.merge("bad", [a, b], tmp_path)


def test_history_must_match_the_rows(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    hist = tmp_path / "extra.history.jsonl"
    hist.write_text("".join(hist.read_text(encoding="utf-8").splitlines(keepends=True)[:-1]), encoding="utf-8")
    with pytest.raises(ValueError, match="history"):
        mg.merge("bad", [a, b], tmp_path)


def test_meta_variants_must_match_the_rows(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    meta_path = tmp_path / "extra.meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    meta["variants"]["ACO"] = {"algorithm": "ACO", "params": {}}
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    with pytest.raises(ValueError, match="meta"):
        mg.merge("bad", [a, b], tmp_path)


def test_unfinished_source_is_refused(tmp_path):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO-LS")
    meta_path = tmp_path / "extra.meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    del meta["finished_at"]
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    with pytest.raises(ValueError, match="finished"):
        mg.merge("bad", [a, b], tmp_path)


def test_csv_format_matches_the_runner_and_provenance_is_kept(pair, tmp_path):
    out = mg.merge("both", pair, tmp_path)
    raw = out.read_bytes()
    assert raw.count(b"\r\n") == raw.count(b"\n") == 9  # csv module default, as experiments.py writes
    source = pair[0].read_bytes().split(b"\r\n")[1:]
    assert raw.split(b"\r\n")[1:5] == [line.replace(b"base,", b"both,", 1) for line in source[:4]]
    meta = json.loads((tmp_path / "both.meta.json").read_text(encoding="utf-8"))
    assert meta["sources"][0]["git_commit"] == "abc1234" and meta["sources"][0]["finished_at"] == "t1"


def test_failed_write_leaves_the_previous_output_untouched(pair, tmp_path, monkeypatch):
    mg.merge("keep", pair, tmp_path)
    before = {p.name: p.read_bytes() for p in tmp_path.glob("keep.*")}

    def boom(*_args, **_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(mg.os, "replace", boom)
    with pytest.raises(OSError):
        mg.merge("keep", pair, tmp_path)
    assert {p.name: p.read_bytes() for p in tmp_path.glob("keep.*")} == before
    assert not list(tmp_path.glob("*.tmp"))


def test_cli_refusal_is_a_message_not_a_traceback(tmp_path, capsys):
    a = _source(tmp_path, "base", "ACO")
    b = _source(tmp_path, "extra", "ACO")
    assert mg.main(["bad", str(a), str(b), "--out", str(tmp_path)]) == 1
    assert "variant" in capsys.readouterr().err


def test_merged_experiment_is_readable_by_paper_numbers(pair, tmp_path):
    from hpfold_tools import paper_numbers as pn

    nums = pn.collect(mg.merge("both", pair, tmp_path))
    assert nums["both/runs"] == "8" and nums["both/ACO-LS/param/p"] == "1"
