"""The environment an MCP server starts with (vectors ``servers.json``)."""

from __future__ import annotations

from typing import Any, Dict

import pytest
from support import cases, ids

from coqui_aos import (
    Environment,
    Error,
    Facts,
    NonDefaultId,
    OverlayTree,
    composed_environment,
    composition_order,
    effective,
    resolve,
    server_environment,
)

SERVERS = cases("servers.json")


def served(case: "Dict[str, Any]") -> Any:
    raw, overlays = case["facts"], case["overlays"]
    active = [
        (
            overlays[name],
            Facts(
                os=raw["os"],
                root=raw["roots"][name],
                identity=name,
                state=raw.get("states", {}).get(name),
                host_env=raw.get("host_env", {}),
                grants=raw.get("grants", {}),
                secrets=raw.get("secrets", {}),
                tree=OverlayTree.from_texts(case.get("files", {}).get(name, {})),
            ),
        )
        for name in composition_order(overlays, resolve(overlays, case["requested"]).install_order)
    ]
    base = Environment(raw.get("base_env", {}), raw["os"] == "windows")
    composed = composed_environment(active, base, {}, [])
    assert composed.env is not None
    facts = next(facts for _manifest, facts in active if facts.identity == case["identity"])
    return server_environment(composed.env, overlays[case["identity"]], facts, case["server"])


@pytest.mark.parametrize("case", SERVERS, ids=ids(SERVERS))
def test_servers_vectors(case):
    try:
        result = served(case)
        got = {"env": result.env.values(), "ungranted": result.ungranted}
    except Error as error:
        got = {"error": error.class_.value, "subject": error.subject}
    assert got == case["expect"]


def manifest(**server: Any) -> "Dict[str, Any]":
    return {"mcp": {"servers": [dict({"name": "docs", "transport": "stdio", "command": "node"}, **server)]}}


FACTS = Facts(
    os="linux",
    root="/ov/tools",
    identity="tools",
    host_env={"DOCS_TOKEN": "s3cret", "EMPTY": ""},
    grants={"env": ["DOCS_TOKEN", "EMPTY"], "secret": ["docs"]},
    secrets={"docs": "s3cret"},
)


def test_names_are_what_the_servers_own_entries_set():
    session = Environment({"HOME": "/home/u", "MODE": "session"})
    result = server_environment(
        session,
        manifest(
            env={
                "MODE": {"value": "x", "if_unset": True},
                "LEFT": {"provider": "env", "key": "NOT_GRANTED", "optional": True},
                "TOKEN": {"secret": "docs"},
                "PATH": "/bin",
                "EMPTY": "entry",
            },
            env_passthrough=["DOCS_TOKEN", "EMPTY", "OTHER"],
        ),
        FACTS,
        "docs",
    )
    assert result.names == ["DOCS_TOKEN", "EMPTY", "TOKEN", "PATH"]
    assert result.env.get("EMPTY") == "entry"
    assert result.ungranted == ["env:NOT_GRANTED", "env:OTHER"]
    assert [tuple(item) for item in result.non_defaults] == [
        (NonDefaultId.ENV_PASSTHROUGH, "DOCS_TOKEN"),
        (NonDefaultId.ENV_PASSTHROUGH, "EMPTY"),
        (NonDefaultId.ENV_SENSITIVE, "PATH"),
        (NonDefaultId.SECRET_READ, "secret:docs"),
    ]
    assert result.env.is_secret("TOKEN") and result.env.is_secret("DOCS_TOKEN")
    assert "s3cret" not in repr(result)
    assert session.values() == {"HOME": "/home/u", "MODE": "session"}


def test_only_a_declared_stdio_server_has_an_environment():
    remote = {
        "mcp": {"servers": [{"name": "docs", "transport": "streamable-http", "url": "https://x.example"}]}
    }
    for given, name in ((manifest(), "other"), (remote, "docs"), ({}, "docs")):
        with pytest.raises(Error) as raised:
            server_environment(Environment(), given, FACTS, name)
        assert (raised.value.class_.value, raised.value.subject) == ("unresolved-reference", name)


def test_an_error_names_the_variable_and_holds_no_secret(monkeypatch):
    monkeypatch.setenv("NOT_GIVEN", "from the process")
    for text in ("${DOCS_TOKEN}", "${NOT_GIVEN}"):
        with pytest.raises(Error) as raised:
            server_environment(
                Environment(), manifest(env={"MODE": text}, env_passthrough=["DOCS_TOKEN"]), FACTS, "docs"
            )
        assert raised.value.subject == "MODE"
        assert "s3cret" not in repr(raised.value) + str(raised.value)


@pytest.mark.parametrize(
    "env, subject",
    [({"X": {"path": "../x"}}, "../x"), ({"X": {"path": "/etc/x"}}, "/etc/x"), ({"A=B": "x"}, "A=B")],
)
def test_an_env_entry_that_leaves_the_overlay_is_refused(env, subject):
    for run in (
        lambda: effective({"env": env}, FACTS),
        lambda: server_environment(Environment(), manifest(env=env), FACTS, "docs"),
    ):
        with pytest.raises(Error) as raised:
            run()
        assert (raised.value.class_.value, raised.value.subject) == ("invalid-reference", subject)
