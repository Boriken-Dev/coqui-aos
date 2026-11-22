"""context.json."""

from __future__ import annotations

from pathlib import PurePath, PurePosixPath
from typing import Dict, List

import pytest
from support import cases, ids

from coqui_aos import FileKind, Metadata, context_files


class Memory:
    """The case's files, and the directories above them, as a filesystem."""

    def __init__(self, files: "List[str]") -> None:
        self.entries: "Dict[PurePath, FileKind]" = {}
        for name in files:
            path = PurePosixPath(name)
            for parent in path.parents:
                self.entries[parent] = FileKind.DIRECTORY
            self.entries[path] = FileKind.FILE

    def metadata(self, path: PurePath) -> Metadata:
        if path not in self.entries:
            raise FileNotFoundError(str(path))
        return Metadata(self.entries[path])

    def read(self, path: PurePath, limit: int) -> bytes:
        return b""

    def list(self, path: PurePath) -> "List[str]":
        if self.entries.get(path) is not FileKind.DIRECTORY:
            raise FileNotFoundError(str(path))
        return [entry.name for entry in self.entries if entry.parent == path and entry != path]


CONTEXT = cases("context.json")


@pytest.mark.parametrize("case", CONTEXT, ids=ids(CONTEXT))
def test_context(case):
    env = case.get("env", {})
    root = case.get("root")
    got = context_files(
        Memory(case["files"]),
        None if root is None else PurePosixPath(root),
        PurePosixPath(case["cwd"]),
        agents_dir=env.get("AGENTS_DIR"),
        agents_context=env.get("AGENTS_CONTEXT"),
        separator=";" if case.get("os") == "windows" else ":",
        native=case.get("native", ()),
        delivered=[PurePosixPath(level) for level in case.get("delivered", ())],
    )
    shown = {
        "files": [path.as_posix() for path in got.files],
        "skipped": [path.as_posix() for path in got.skipped],
        "ignored": got.ignored,
        "levels": [path.as_posix() for path in got.levels],
    }
    expect = case["expect"]
    assert {key: shown[key] for key in expect} == expect
    if "ignored" not in expect:
        assert got.ignored == []
