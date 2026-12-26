//! The environment one MCP server starts with, past what `servers.json` holds.

use coqui_aos::{
    Class, Document, Environment, Facts, NonDefaultId, OverlayTree, effective, server_environment,
};
use serde_json::{Value, json};

fn manifest(more: &Value) -> Document {
    let mut server = json!({"name": "docs", "transport": "stdio", "command": "node"});
    for (key, value) in more.as_object().expect("an object") {
        server[key] = value.clone();
    }
    document(&json!({"mcp": {"servers": [server]}}))
}

fn document(value: &Value) -> Document {
    value.as_object().expect("an object").clone()
}

fn facts() -> Facts {
    let mut facts = Facts::new("linux");
    facts.root = "/ov/tools".to_owned();
    facts.identity = "tools".to_owned();
    facts.host_env = [("DOCS_TOKEN", "s3cret"), ("EMPTY", "")]
        .map(|(name, value)| (name.to_owned(), value.to_owned()))
        .into_iter()
        .collect();
    facts.grants.insert(
        "env".to_owned(),
        vec!["DOCS_TOKEN".to_owned(), "EMPTY".to_owned()],
    );
    facts
        .grants
        .insert("secret".to_owned(), vec!["docs".to_owned()]);
    facts.secrets.insert("docs".to_owned(), "s3cret".to_owned());
    facts
}

#[test]
fn names_are_what_the_servers_own_entries_set() {
    let base = [("HOME", "/home/u"), ("MODE", "session")]
        .map(|(name, value)| (name.to_owned(), value.to_owned()));
    let session = Environment::new(base, false);
    let given = manifest(&json!({
        "env": {
            "MODE": {"value": "x", "if_unset": true},
            "LEFT": {"provider": "env", "key": "NOT_GRANTED", "optional": true},
            "TOKEN": {"secret": "docs"},
            "PATH": "/bin",
            "EMPTY": "entry",
        },
        "env_passthrough": ["DOCS_TOKEN", "EMPTY", "OTHER"],
    }));
    let found = server_environment(&session, &given, &facts(), "docs").expect("an environment");
    let mut names = found.names.clone();
    names.sort();
    assert_eq!(names, ["DOCS_TOKEN", "EMPTY", "PATH", "TOKEN"]);
    assert_eq!(found.env.get("EMPTY"), Some("entry"));
    assert_eq!(found.env.get("MODE"), Some("session"));
    assert_eq!(found.ungranted, ["env:NOT_GRANTED", "env:OTHER"]);
    let reported: Vec<(NonDefaultId, &str)> = found
        .non_defaults
        .iter()
        .map(|setting| (setting.id, setting.subject.as_str()))
        .collect();
    assert_eq!(reported.len(), 4);
    for wanted in [
        (NonDefaultId::EnvPassthrough, "DOCS_TOKEN"),
        (NonDefaultId::EnvPassthrough, "EMPTY"),
        (NonDefaultId::EnvSensitive, "PATH"),
        (NonDefaultId::SecretRead, "secret:docs"),
    ] {
        assert!(reported.contains(&wanted), "{wanted:?}");
    }
    assert!(found.env.is_secret("TOKEN") && found.env.is_secret("DOCS_TOKEN"));
    assert!(!format!("{found:?}").contains("s3cret"));
    assert_eq!(session.values().len(), 2);
}

#[test]
fn only_a_declared_stdio_server_has_an_environment() {
    let remote = document(&json!({"mcp": {"servers": [
        {"name": "docs", "transport": "streamable-http", "url": "https://x.example"}
    ]}}));
    for (given, name) in [
        (manifest(&json!({})), "other"),
        (remote, "docs"),
        (Document::new(), "docs"),
    ] {
        let error = server_environment(&Environment::default(), &given, &facts(), name)
            .expect_err("no such server");
        assert_eq!(
            (error.class, error.subject.as_str()),
            (Class::UnresolvedReference, name)
        );
    }
}

#[test]
fn an_error_names_the_variable_and_holds_no_secret() {
    for text in ["${DOCS_TOKEN}", "${AOS_TEST_NOT_GIVEN}"] {
        let given = manifest(&json!({"env": {"MODE": text}, "env_passthrough": ["DOCS_TOKEN"]}));
        let error = server_environment(&Environment::default(), &given, &facts(), "docs")
            .expect_err("refused");
        assert_eq!(error.subject, "MODE");
        assert!(!format!("{error:?} {error}").contains("s3cret"));
    }
}

#[test]
fn an_env_entry_that_leaves_the_overlay_is_refused() {
    for (env, subject) in [
        (json!({"X": {"path": "../x"}}), "../x"),
        (json!({"X": {"path": "/etc/x"}}), "/etc/x"),
        (json!({"A=B": "x"}), "A=B"),
    ] {
        let mut facts = facts();
        facts.tree = OverlayTree::default();
        let own = effective(&document(&json!({"env": env})), &facts).expect_err("refused");
        let served = server_environment(
            &Environment::default(),
            &manifest(&json!({"env": env})),
            &facts,
            "docs",
        )
        .expect_err("refused");
        for error in [own, served] {
            assert_eq!(
                (error.class, error.subject.as_str()),
                (Class::InvalidReference, subject)
            );
        }
    }
}
