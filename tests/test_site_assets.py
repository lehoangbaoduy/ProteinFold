"""Site icon and link preview (spec PFOLD-DOM-025): the preview image is drawn from real results."""

import re
import xml.etree.ElementTree as ET
from pathlib import Path

import matplotlib.image as mpimg
import pytest

from hpfold_tools import site_assets as sa
from hpfold_tools.analysis import load_runs

ROOT = Path(__file__).resolve().parents[1]
MAIN_2D = ROOT / "results" / "main_2d.csv"
INDEX_HTML = ROOT / "web" / "index.html"


def test_preview_image_is_1200_by_630_and_shows_the_real_best_aco_fold(tmp_path):
    info = sa.og_image(MAIN_2D, tmp_path / "og.png")
    pixels = mpimg.imread(info["path"])
    assert pixels.shape[:2] == (630, 1200)
    runs = load_runs(MAIN_2D)
    aco = runs[(runs["variant"] == "ACO") & (runs["seq_id"] == "S1-7")].dropna(subset=["best_energy"])
    best = aco["best_energy"].min()
    assert info["energy"] == best
    assert info["seed"] == aco.loc[aco["best_energy"] == best, "seed"].min()  # lowest seed among ties


def test_preview_image_is_byte_reproducible(tmp_path):
    a = sa.og_image(MAIN_2D, tmp_path / "a.png")["path"].read_bytes()
    b = sa.og_image(MAIN_2D, tmp_path / "b.png")["path"].read_bytes()
    assert a == b  # regenerating does not churn git


def test_cli_writes_the_preview_image(tmp_path):
    out = tmp_path / "og-image.png"
    assert sa.main(["--out", str(out)]) == 0
    assert out.stat().st_size > 10_000


@pytest.mark.parametrize(
    "pattern",
    [
        r'<link rel="icon" type="image/svg\+xml" href="/favicon\.svg" />',
        r'<meta property="og:title" content="[^"]+" />',
        r'<meta property="og:description" content="[^"]*search[^"]*" />',
        r'<meta property="og:image" content="%SITE_URL%og-image\.png" />',
        r'<meta property="og:image:alt" content="[^"]+" />',
        r'<meta property="og:url" content="%SITE_URL%" />',
        r'<meta name="twitter:card" content="summary_large_image" />',
    ],
)
def test_page_head_links_the_icon_and_preview(pattern):
    assert re.search(pattern, INDEX_HTML.read_text(encoding="utf-8")), pattern


def test_default_site_url_is_absolute_and_ends_with_a_slash():
    config = (ROOT / "web" / "vite.config.ts").read_text(encoding="utf-8")
    match = re.search(r'DEFAULT_SITE_URL = "(https://\S+/)";', config)
    assert match, "the default site URL must be an absolute https URL ending in /"


def test_favicon_is_a_small_fold_with_filled_h_and_hollow_p_beads():
    svg = ET.parse(ROOT / "web" / "public" / "favicon.svg").getroot()  # our own file, not untrusted input
    circles = [c for c in svg.iter() if c.tag.endswith("circle")]
    fills = {c.get("fill") for c in circles}
    assert len(circles) >= 4
    assert "#FFFFFF" in fills and "#B5306A" in fills  # P hollow (white), H filled (token --pf-h)
