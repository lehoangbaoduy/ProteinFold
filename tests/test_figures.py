"""Paper figure tests (PRD FR-A3..A5; plan T4.2; spec PFOLD-DOM-007)."""

import itertools
import math

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pytest

from hpfold_tools import experiments as ex
from hpfold_tools import figures as fg

CONFIG = """
name = "fig"
dim = 2
instances = ["S1-1", "S1-2"]
seeds = 3
budget_c = 0
budget_min = 400
stop_at_best_known = false

[[variants]]
label = "GA"
algorithm = "GA"
params = { pop_size = 20 }

[[variants]]
label = "PSO"
algorithm = "PSO"
"""


@pytest.fixture(autouse=True)
def _close():
    yield
    plt.close("all")


@pytest.fixture(scope="module")
def experiment(tmp_path_factory):
    root = tmp_path_factory.mktemp("fig")
    cfg_path = root / "fig.toml"
    cfg_path.write_text(CONFIG, encoding="utf-8")
    ex.run_experiment(ex.load_config(cfg_path), root / "results", workers=1)
    return root / "results" / "fig.csv"


def test_step_values_hold_until_next_point():
    points = [[0, None], [10, -3], [25, -5]]
    assert fg.step_values(points, [0, 5, 10, 24, 25, 100]) == [None, None, -3, -3, -5, -5]


def test_convergence_bands_hand_computed():
    histories = [
        [[0, None], [10, -2], [20, -4]],
        [[0, None], [5, -1], [30, -6]],
        [[0, None], [15, -3]],
    ]
    bands = fg.convergence_bands(histories, [0, 10, 20, 30])
    assert bands["count"] == [0, 2, 3, 3]
    assert math.isnan(bands["median"][0])
    assert bands["median"][1:] == pytest.approx([-1.5, -3.0, -4.0])
    assert bands["q25"][1] == pytest.approx(-1.75) and bands["q75"][1] == pytest.approx(-1.25)
    assert bands["q25"][2] == pytest.approx(-3.5) and bands["q75"][2] == pytest.approx(-2.0)


def test_convergence_figure_structure(experiment, tmp_path):
    fig = fg.convergence_figure(experiment, experiment.parent / "fig.history.jsonl")
    panels = [ax for ax in fig.axes if ax.get_title()]
    assert sorted(ax.get_title().split()[0] for ax in panels) == ["S1-1", "S1-2"]
    for ax in panels:
        labels = {ln.get_label() for ln in ax.get_lines()}
        assert {"GA", "PSO"} <= labels
        assert any(ln.get_gid() == "best_known" for ln in ax.get_lines())
    out = tmp_path / "conv.png"
    fig.savefig(out)
    assert out.stat().st_size > 1000


def test_box_figure_reports_na_instead_of_plotting_zero(experiment, tmp_path):
    import csv

    rows = list(csv.DictReader(experiment.open(encoding="utf-8")))
    rows[0]["best_energy"] = rows[0]["best_moves"] = rows[0]["evals_to_best"] = ""
    na_csv = tmp_path / "na.csv"
    with na_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    fig = fg.box_figure(na_csv)
    panels = [ax for ax in fig.axes if ax.get_title()]
    assert len(panels) == 2
    texts = " ".join(t.get_text() for ax in panels for t in ax.texts)
    assert "NA" in texts  # the failed run is reported, not drawn as energy 0
    for ax in panels:
        assert all(y < 0 for line in ax.get_lines() if line.get_gid() == "best_known" for y in line.get_ydata())


def test_best_folds_figure_has_one_panel_per_variant_and_sequence(experiment):
    fig = fg.best_folds_figure(experiment)
    assert len([ax for ax in fig.axes if ax.get_title()]) == 4


def test_cli_writes_png_and_pdf(experiment, tmp_path):
    out = tmp_path / "figs"
    assert fg.main([str(experiment), "--out", str(out)]) == 0
    for name in ("convergence", "boxes", "best_folds"):
        for suffix in (".png", ".pdf"):
            assert (out / f"{name}{suffix}").stat().st_size > 1000


def test_convergence_x_ticks_are_compact(experiment):
    fig = fg.convergence_figure(experiment, experiment.parent / "fig.history.jsonl")
    fig.canvas.draw()
    for ax in (a for a in fig.axes if a.get_title()):
        labels = [t.get_text() for t in ax.get_xticklabels() if t.get_text()]
        assert 2 <= len(labels) <= 6
        assert all(label == "0" or label.endswith("k") for label in labels)


# ---------------------------------------------------------------- review round 1 ----

def _rewrite(experiment, tmp_path, mutate, name="mut.csv"):
    import csv

    rows = list(csv.DictReader(experiment.open(encoding="utf-8")))
    rows = mutate(rows)
    out = tmp_path / name
    with out.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    return out


def _na(row):
    row["best_energy"] = row["best_moves"] = row["evals_to_best"] = ""
    return row


def test_box_figure_survives_an_all_na_sequence_and_counts_exactly(experiment, tmp_path):
    path = _rewrite(experiment, tmp_path, lambda rows: [_na(r) if r["seq_id"] == "S1-2" else r for r in rows])
    fig = fg.box_figure(path)
    panel = next(ax for ax in fig.axes if ax.get_title().startswith("S1-2"))
    labels = sorted(t.get_text() for t in panel.texts)
    assert labels == ["NA: 3", "NA: 3"]


def test_step_value_is_held_after_an_early_stop():
    stopped = [[0, None], [40, -9]]  # run reached E* at 40 evaluations and stopped
    assert fg.step_values(stopped, [39, 40, 400, 10_000]) == [None, -9, -9, -9]


def test_median_is_drawn_only_where_every_run_has_a_valid_fold(tmp_path):
    histories = [[[0, None], [10, -2]], [[0, None], [50, -3]]]
    grid = [0, 10, 20, 50, 60]
    masked = fg.masked_bands(histories, grid)
    assert [math.isnan(v) for v in masked["median"]] == [True, True, True, False, False]
    assert masked["median"][3] == pytest.approx(-2.5)


def test_best_folds_in_3d_and_no_valid_fold_panel(tmp_path):
    cfg = tmp_path / "d3.toml"
    cfg.write_text(CONFIG.replace('name = "fig"', 'name = "d3"').replace("dim = 2", "dim = 3")
                   .replace('instances = ["S1-1", "S1-2"]', 'instances = ["S2-1"]').replace("seeds = 3", "seeds = 1"),
                   encoding="utf-8")
    ex.run_experiment(ex.load_config(cfg), tmp_path / "r", workers=1)
    path = _rewrite(tmp_path / "r" / "d3.csv", tmp_path, lambda rows: [_na(r) if r["variant"] == "PSO" else r for r in rows])
    fig = fg.best_folds_figure(path)
    titled = [ax for ax in fig.axes if ax.get_title()]
    assert any(ax.name == "3d" for ax in titled)
    assert any("no valid fold" in ax.get_title() for ax in titled)


def test_mixed_dimensions_are_rejected(experiment, tmp_path):
    def mix(rows):
        rows[0]["dim"] = "3"
        return rows

    with pytest.raises(ValueError, match="dim"):
        fg.best_folds_figure(_rewrite(experiment, tmp_path, mix))


def test_convergence_legend_does_not_cover_axis_labels(experiment):
    fig = fg.convergence_figure(experiment, experiment.parent / "fig.history.jsonl")
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    legend_box = fig.legends[0].get_window_extent(renderer)
    for ax in (a for a in fig.axes if a.get_title()):
        assert not legend_box.overlaps(ax.xaxis.label.get_window_extent(renderer))


def test_legend_clear_of_labels_with_many_variants():
    csv_path = ex.ROOT / "results" / "penalty_repair.csv"  # committed: 8 variants -> 2 legend rows
    fig = fg.convergence_figure(csv_path)
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    legend_box = fig.legends[0].get_window_extent(renderer)
    for ax in (a for a in fig.axes if a.get_title()):
        assert not legend_box.overlaps(ax.xaxis.label.get_window_extent(renderer))


def test_box_figure_with_many_variants_keeps_labels_apart(experiment, tmp_path):
    def many(rows):
        out = []
        for k in range(fg.CROWDED_VARIANTS + 2):  # e.g. a one-at-a-time sensitivity study
            out += [{**r, "variant": f"{r['variant']}-v{k}"} for r in rows]
        return out

    fig = fg.box_figure(_rewrite(experiment, tmp_path, many))
    fig.canvas.draw()
    for ax in fig.axes:
        assert all(t.get_rotation() == 90 for t in ax.get_xticklabels())
        boxes = [t.get_window_extent() for t in ax.get_xticklabels() if t.get_text()]
        assert not any(a.overlaps(b) for a, b in itertools.pairwise(boxes))  # neighbouring labels apart


def test_saved_figures_are_byte_reproducible(tmp_path, monkeypatch):
    def render(sub):
        monkeypatch.setenv("SOURCE_DATE_EPOCH", "0" if sub == "a" else "1700000000")  # different clocks
        fig, ax = plt.subplots()
        ax.plot([0, 1], [0, -1])
        return fg.save(fig, tmp_path / sub, "f")

    first, second = render("a"), render("b")
    for a, b in zip(first, second, strict=True):
        assert a.read_bytes() == b.read_bytes(), a.name  # no timestamps: regenerating does not churn git


def test_convergence_figure_can_show_selected_sequences(experiment):
    fig = fg.convergence_figure(experiment, sequences=["S1-2"])
    titles = [ax.get_title() for ax in fig.axes if ax.get_visible()]
    assert len(titles) == 1 and titles[0].startswith("S1-2")
    with pytest.raises(ValueError, match="S9-9"):
        fg.convergence_figure(experiment, sequences=["S9-9"])


def test_convergence_figure_rejects_an_empty_selection(experiment):
    with pytest.raises(ValueError, match="at least one"):
        fg.convergence_figure(experiment, sequences=[])


# --- PFOLD-DOM-021: best-folds figure for a selected subset (the paper's fold figure) ---

def test_best_folds_figure_draws_only_the_selected_sequences_in_order(experiment):
    fig = fg.best_folds_figure(experiment, sequences=["S1-2", "S1-1"])
    titles = [ax.get_title() for ax in fig.axes if ax.get_title()]
    # rows are variants, columns the selection in the order given
    assert [t.split("\n")[0] for t in titles] == ["GA · S1-2", "GA · S1-1", "PSO · S1-2", "PSO · S1-1"]


def test_best_folds_figure_rejects_unknown_and_empty_selections(experiment):
    with pytest.raises(ValueError, match="S9-9"):
        fg.best_folds_figure(experiment, sequences=["S1-1", "S9-9"])
    with pytest.raises(ValueError, match="at least one"):
        fg.best_folds_figure(experiment, sequences=[])


def test_cli_folds_flag_writes_only_the_selected_fold_figure(experiment, tmp_path):
    out = tmp_path / "figs"
    assert fg.main([str(experiment), "--out", str(out), "--folds", "S1-2", "S1-1"]) == 0
    assert sorted(p.name for p in out.iterdir()) == ["best_folds_S1-2_S1-1.pdf", "best_folds_S1-2_S1-1.png"]


# --- PFOLD-DOM-031: wide fold figure (rows = sequences, columns = algorithms) for a full-width float ---

def test_best_folds_figure_by_sequence_puts_algorithms_in_columns(experiment):
    fig = fg.best_folds_figure(experiment, sequences=["S1-2", "S1-1"], by_sequence=True)
    titles = [ax.get_title() for ax in fig.axes if ax.get_title()]
    assert [t.split("\n")[0] for t in titles] == ["GA · S1-2", "PSO · S1-2", "GA · S1-1", "PSO · S1-1"]


def test_wide_fold_figure_with_more_algorithms_than_sequences_is_wider_than_tall(experiment, tmp_path):
    def four(rows):
        return [{**r, "variant": f"{r['variant']}{k}"} for k in (1, 2) for r in rows]

    fig = fg.best_folds_figure(_rewrite(experiment, tmp_path, four), sequences=["S1-1"], by_sequence=True)
    width, height = fig.get_size_inches()
    assert width > height


def test_cli_wide_flag_keeps_the_file_name(experiment, tmp_path):
    out = tmp_path / "figs"
    assert fg.main([str(experiment), "--out", str(out), "--folds", "S1-1", "--wide"]) == 0
    assert sorted(p.name for p in out.iterdir()) == ["best_folds_S1-1.pdf", "best_folds_S1-1.png"]


# --- PFOLD-DOM-032: compact one-row convergence and box figures for a short full-width float ---

def _row_of_visible_axes(fig):
    axes = [ax for ax in fig.axes if ax.get_visible()]
    return {round(ax.get_position().y0, 3) for ax in axes}, axes


def test_box_figure_can_show_selected_sequences(experiment):
    fig = fg.box_figure(experiment, sequences=["S1-2"])
    titles = [ax.get_title() for ax in fig.axes if ax.get_visible()]
    assert len(titles) == 1 and titles[0].startswith("S1-2")


def test_compact_figures_put_every_selected_sequence_in_one_row(experiment):
    history = experiment.parent / "fig.history.jsonl"
    for fig in (fg.convergence_figure(experiment, history, sequences=["S1-2", "S1-1"], compact=True),
                fg.box_figure(experiment, sequences=["S1-2", "S1-1"], compact=True)):
        rows, axes = _row_of_visible_axes(fig)
        assert len(axes) == 2 and len(rows) == 1
        assert [ax.get_title().split(" ")[0] for ax in axes] == ["S1-2", "S1-1"]
        assert axes[0].get_ylabel() and not axes[1].get_ylabel()  # one y label for the row
        width, height = fig.get_size_inches()
        assert width > height


def test_cli_panels_flag_writes_compact_convergence_and_boxes_only(experiment, tmp_path):
    out = tmp_path / "figs"
    assert fg.main([str(experiment), "--out", str(out), "--panels", "S1-2", "S1-1"]) == 0
    assert sorted(p.name for p in out.iterdir()) == [
        "boxes_S1-2_S1-1.pdf", "boxes_S1-2_S1-1.png", "convergence_S1-2_S1-1.pdf", "convergence_S1-2_S1-1.png"]
