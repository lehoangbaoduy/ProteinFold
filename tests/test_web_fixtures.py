"""The decoder fixture shared with the web replay (web/src/results/results.test.ts).

The paper-results tab replays recorded runs from their move strings, so the TypeScript decoder
must produce exactly the coordinates, contacts and energies of hpfold.hp_model. This test pins
the fixture to the Python model; the TypeScript test pins the browser to the fixture.
"""

from __future__ import annotations

import json
from pathlib import Path

from hpfold.hp_model import contacts, decode, energy, is_valid

FIXTURE = Path(__file__).parent / "fixtures" / "web_decode_cases.json"


def test_fixture_matches_the_python_model():
    cases = json.loads(FIXTURE.read_text())["cases"]
    assert len(cases) >= 10
    assert {c["dim"] for c in cases} == {2, 3}
    for case in cases:
        coords = decode(case["moves"])[: len(case["sequence"])]
        assert [list(p) for p in coords] == case["coords"]
        if is_valid(coords):
            assert [list(p) for p in contacts(case["sequence"], coords)] == case["contacts"]
            assert energy(case["sequence"], coords) == case["energy"]
        else:
            assert case["contacts"] is None and case["energy"] is None
