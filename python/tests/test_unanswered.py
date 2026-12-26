"""Vectors the library has no function for (``harness.json``, ``commands.json``): what it does have is
checked, and each case is counted as skipped."""

from __future__ import annotations

import pytest
from support import NO_COMMANDS, NO_HINTS, cases, ids, no_api

from coqui_aos import OverlayTree, harness_context_of, validate

HARNESS = cases("harness.json")
COMMANDS = cases("commands.json")


@pytest.mark.parametrize("case", HARNESS, ids=ids(HARNESS))
def test_harness(case):
    tree = OverlayTree(case.get("files", []))
    assert validate(case["manifest"], None) == []
    assert harness_context_of(case["manifest"], case["harness"], tree) == case["expect"]["context"]
    no_api(NO_HINTS)


@pytest.mark.parametrize("case", COMMANDS, ids=ids(COMMANDS))
def test_commands(case):
    assert [
        validate(manifest, None) for manifest in case["overlays"].values() if validate(manifest, None)
    ] == []
    no_api(NO_COMMANDS)
