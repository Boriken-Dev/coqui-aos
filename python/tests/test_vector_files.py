"""Every vector file is run by a test, and only the cases the library has no function for are skipped."""

from __future__ import annotations

import re
from pathlib import Path

from support import NO_API, VECTORS, cases

TESTS = Path(__file__).parent

# The test module that reads each vector file.
RUNNERS = {
    "archive.json": ("test_digest.py",),
    "commands.json": ("test_unanswered.py",),
    "harness.json": ("test_unanswered.py",),
    "reading.json": ("test_document.py", "test_dotenv.py", "test_catalog.py"),
    "front_matter.json": ("test_front_matter.py",),
    "skills.json": ("test_skills.py",),
    "validation.json": ("test_validate.py",),
    "names.json": ("test_names.py",),
    "source.json": ("test_source.py",),
    "digest.json": ("test_digest.py",),
    "compose.json": ("test_compose.py",),
    "effective.json": ("test_effective.py",),
    "catalog.json": ("test_catalog.py",),
    "hooks.json": ("test_hooks.py",),
    "templating.json": ("test_templating.py",),
    "knowledge.json": ("test_knowledge.py",),
    "knowledge_search.json": ("test_knowledge.py",),
    "context.json": ("test_project_context.py",),
    "requirements.json": ("test_requirements.py",),
    "servers.json": ("test_servers.py",),
}


def test_every_vector_file_has_a_runner():
    assert {path.name for path in VECTORS.glob("*.json") if path.name != "AOS-SOURCE.json"} == set(RUNNERS)


def test_each_runner_reads_its_file():
    for name, runners in RUNNERS.items():
        assert any(name in (TESTS / runner).read_text(encoding="utf-8") for runner in runners), name


def test_no_test_skips_a_vector():
    for path in TESTS.glob("test_*.py"):
        if path.name == "test_digest_on_disk.py":
            continue  # skips a platform that cannot hold a tree, counted in the run's report
        text = path.read_text(encoding="utf-8")
        # The one skip is a real-filesystem test on an account that may not create links.
        text = text.replace('pytest.skip("this account may not create symbolic links")', "")
        assert not re.search(r"pytest\.(skip|mark\.skip|xfail)", text), path.name


def test_the_cases_without_a_function_are_counted():
    mismatched = [case for case in cases("archive.json") if case["expect"].get("error") == "name-mismatch"]
    assert NO_API == {
        "archive.json": len(mismatched),
        "harness.json": len(cases("harness.json")),
        "commands.json": len(cases("commands.json")),
    }
