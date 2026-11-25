"""Lint is part of the test suite (as web/src/lint.test.ts is for the web app): ruff must be
clean on src/ and tests/ before any change counts as green."""

from __future__ import annotations

import shutil
import subprocess  # nosec B404 - runs the project's own linter on the project's own files
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_ruff_is_clean():
    ruff = shutil.which("ruff")
    if ruff is None:
        pytest.skip("ruff is not installed (uv sync --group dev)")
    result = subprocess.run([ruff, "check", "src", "tests"], cwd=ROOT, capture_output=True, text=True, check=False)  # nosec B603
    assert result.returncode == 0, result.stdout + result.stderr
