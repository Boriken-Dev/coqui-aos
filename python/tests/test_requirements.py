"""requirements.json, and the lines of a requirements file the vectors do not write."""

from __future__ import annotations

import time

import pytest
from support import cases, ids

from coqui_aos import (
    Class,
    Error,
    OverlayTree,
    PartialLock,
    check_requirements,
    dependencies_of,
    environments,
)

REQUIREMENTS = cases("requirements.json")
FILE = "lib/python/requirements.txt"
HASH = " --hash=sha256:" + "0a" * 32
SHAPE = "not a name with its extras, versions and marker"
DIGEST = "a hash that is not an algorithm and a digest"
SHA256 = "a hash that is not sha256: and 64 hexadecimal digits"
VARIABLE = "a variable, which pip would expand"


@pytest.mark.parametrize("case", REQUIREMENTS, ids=ids(REQUIREMENTS))
def test_requirements(case):
    expect = case["expect"]
    if "error" not in expect:
        assert expect == {"valid": True}
        check_requirements(case["text"], case["locked"])
        return
    with pytest.raises(Error) as raised:
        check_requirements(case["text"], case["locked"])
    assert raised.value.class_ == expect["error"]


def test_every_requirements_case_ran():
    assert len(REQUIREMENTS) == 44


@pytest.mark.parametrize(
    "text, locked, why, line",
    [
        ("-r other.txt\n", False, "an option, and only requirements are read", 1),
        ("pkg @ https://example.com/x.whl\n", False, "a direct URL", 1),
        ("pkg==1 --index-url=https://u:p@host\n", False, "an option other than --hash", 1),
        ('pkg; python_version < "3 -r x"\n', False, "an option other than --hash", 1),
        ("pkg==1+a.zip\n", False, "the name of an archive, which pip would install as a file", 1),
        ("pkg; python_version\n", False, SHAPE, 1),
        ("pkg; (python_version < '4'\n", False, SHAPE, 1),
        ("pkg==1\t" + HASH.strip() + "\n", False, SHAPE, 1),
        ("pkg\n", True, "a requirement not pinned with ==", 1),
        ("pkg===1" + HASH + "\n", True, "a requirement not pinned with ==", 1),
        ("pkg==1,<2" + HASH + "\n", True, "a requirement not pinned with ==", 1),
        ("pkg==1\n", True, "a requirement without a hash", 1),
        ("a==1 \\\n" + HASH + "\n\nb==1 \\\n -r x\n", False, "an option other than --hash", 4),
        ("pkg==1 --hash\n", False, DIGEST, 1),
        ("pkg==1 --hash -r\n", False, DIGEST, 1),
        ("pkg==1 --hash=sha256\n", False, DIGEST, 1),
        ("pkg==1 --hash=md5:" + "ab" * 16 + "\n", True, SHA256, 1),
        ("pkg==1" + HASH + " --hash=sha256:abcd\n", True, SHA256, 1),
        ("pkg (>=1\n", False, SHAPE, 1),
        ("pkg >=1)\n", False, SHAPE, 1),
        ("pkg[a,]\n", False, SHAPE, 1),
        ("pkg; os_name == '${HOME}'\n", False, VARIABLE, 1),
        ("pkg; os_name == 'x' @ https://example.com/x.whl\n", False, SHAPE, 1),
        ("\ufeff-r more.txt\n", False, "an option, and only requirements are read", 1),
    ],
)
def test_a_refused_line_is_named_by_its_reason_and_number(text, locked, why, line):
    with pytest.raises(Error) as raised:
        check_requirements(text, locked)
    assert raised.value.class_ is Class.INVALID_REQUIREMENTS
    assert (raised.value.subject, raised.value.line) == (why, line)
    assert "example.com" not in str(raised.value) and "u:p" not in str(raised.value)


def test_requirements_that_are_plain_pass():
    check_requirements("# c\npkg==1.0 ; python_version < '3.12'\nother>=2 # note\n\n", False)
    check_requirements("a; 'x' not in os_name and (b == \"-c\" or c ~= '1')\n", False)
    check_requirements("# -*- coding: UTF-8 -*-\na\n# coding: latin-1\n", False)
    check_requirements("a==1" + HASH + "\n", True)


def test_versions_in_parentheses_pass():
    check_requirements("requests (>=2.0)\nrich[dev](>=13, <14) ; python_version >= '3.9'\nx ()\n", False)
    check_requirements("requests (==2.0)" + HASH + "\n", True)


def test_a_comment_naming_any_encoding_is_a_comment():
    for encoding in ("ascii", "utf_8", "latin-1", "utf-7"):
        check_requirements("# coding: %s\nx==1\n" % encoding, False)
        check_requirements("#!/bin/true\n# -*- coding: %s -*-\nx==1\n" % encoding, False)


def test_a_hash_after_a_space_and_any_algorithm_outside_a_lock_pass():
    check_requirements("a==1 --hash " + HASH.split("=")[1] + "\n", False)
    check_requirements("a==1 --hash " + HASH.split("=")[1] + "\n", True)
    check_requirements("a==1 --hash=sha512:" + "ab" * 64 + " --hash=md5:abcd\n", False)
    check_requirements("a==1 --hash=sha256:abcd\n", False)


def test_empty_extras_pass():
    check_requirements("foo[]\nbar[ ]>=1\n", False)


def test_a_marker_string_holds_any_character():
    check_requirements("a; platform_version == '/:;#@?[]{}$%^&|`~=+<>! x'\n", False)
    check_requirements('a; platform_release == "x@https://y"\n', False)
    check_requirements('a; os_name == "it\'s" and \'say "hi"\' in platform_version\n', False)


def test_a_leading_byte_order_mark_is_dropped():
    check_requirements("\ufeffrequests==2.32.3\n", False)
    check_requirements("\ufeff# tools\nrequests\n", False)


def test_a_hidden_line_counts_for_the_lock_and_for_the_pins():
    # The comment ends at its own line, so ``b`` is a requirement, and one without a hash.
    text = "a==1" + HASH + "\n# note \\\nb==2\n"
    with pytest.raises(PartialLock):
        dependencies_of({}, OverlayTree.from_texts({FILE: text}), "linux")
    trees = {
        "one": OverlayTree.from_texts({FILE: "# note \\\nb==2\n"}),
        "two": OverlayTree.from_texts({FILE: "a # note\rB==3\n"}),
    }
    got = environments({"one": {}, "two": {}}, ["one", "two"], trees, "linux")
    assert got.blocked == ["one", "two"]


def test_a_hostile_file_is_read_in_linear_time():
    many = 100_000
    started = time.monotonic()
    for text in (
        "a" + " " * many + "b",
        "a" + "#" * many,
        "a -" * many,
        "a; '" + "'\"" * many,
        "a; " + "(" * many,
        "a[" + "b," * many,
        "a" + "==1," * many,
        "#" + "coding:" * many,
        "a\\\n" * many,
        "a (" + ">=1," * many,
        "a" + " --hash" * many,
        "a; '" + "@" * many,
    ):
        try:
            check_requirements(text, False)
        except Error:
            pass
    assert time.monotonic() - started < 10
