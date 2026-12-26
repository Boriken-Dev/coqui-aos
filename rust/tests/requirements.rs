//! The lines of a requirements file the vectors do not write.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use coqui_aos::{Document, OverlayTree, check_requirements, dependencies_of, environments};

const FILE: &str = "lib/python/requirements.txt";

fn hash() -> String {
    format!(" --hash=sha256:{}", "0a".repeat(32))
}

#[test]
fn a_refused_line_is_named_by_its_reason_and_number() {
    let shape = "not a name with its extras, versions and marker";
    let encoding = "a comment that declares an encoding other than UTF-8";
    let unpinned = "a requirement not pinned with ==";
    let option = "an option other than --hash";
    let hash = hash();
    for (text, locked, why, line) in [
        (
            "-r x.txt\n".to_owned(),
            false,
            "an option, and only requirements are read",
            1,
        ),
        (
            "pkg==1 --index-url=https://u:p@host\n".to_owned(),
            false,
            option,
            1,
        ),
        (
            "pkg; python_version < \"3 -r x\"\n".to_owned(),
            false,
            option,
            1,
        ),
        (
            "pkg==1+a.zip\n".to_owned(),
            false,
            "the name of an archive, which pip would install as a file",
            1,
        ),
        ("pkg; python_version\n".to_owned(), false, shape, 1),
        ("pkg; (python_version < '4'\n".to_owned(), false, shape, 1),
        (format!("pkg==1\t{}\n", hash.trim()), false, shape, 1),
        (format!("pkg===1{hash}\n"), true, unpinned, 1),
        (format!("pkg==1,<2{hash}\n"), true, unpinned, 1),
        (
            "pkg==1\n".to_owned(),
            true,
            "a requirement without a hash",
            1,
        ),
        (
            format!("a==1 \\\n{hash}\n\nb==1 \\\n -r x\n"),
            false,
            option,
            4,
        ),
        ("# coding: utf-7\nx==1\n".to_owned(), false, encoding, 1),
        (
            "\n# vim: set fileencoding=latin-1 :\n".to_owned(),
            false,
            encoding,
            2,
        ),
    ] {
        let error = check_requirements(&text, locked).expect_err(&text);
        assert_eq!(error.class.as_str(), "invalid-requirements");
        assert_eq!((error.subject.as_str(), error.line), (why, Some(line)));
        assert!(!format!("{error:?} {error}").contains("u:p"));
    }
    for text in [
        "a; 'x' not in os_name and (b == \"-c\" or c ~= '1')\n",
        "# -*- coding: UTF-8 -*-\na\n# coding: latin-1\n",
    ] {
        check_requirements(text, false).expect(text);
    }
}

#[test]
fn a_hidden_requirement_counts_for_the_lock_and_for_the_pins() {
    let tree = |text: &str| OverlayTree::from_texts([(FILE, text)]);
    // The comment ends at its own line, so `b` is a requirement, and one without a hash.
    let partial = tree(&format!("a==1{}\n# note \\\nb==2\n", hash()));
    dependencies_of(&Document::new(), &partial, "linux").expect_err("a partial lock");
    let names = ["one".to_owned(), "two".to_owned()];
    let overlays: BTreeMap<String, Document> = names
        .iter()
        .map(|name| (name.clone(), Document::new()))
        .collect();
    let trees = BTreeMap::from([
        (names[0].clone(), tree("# note \\\nb==2\n")),
        (names[1].clone(), tree("a # note\rB==3\n")),
    ]);
    let got = environments(&overlays, &names, &trees, "linux", &[]).expect("environments");
    assert_eq!(got.blocked, names);
}

#[test]
fn a_hostile_file_is_read_in_linear_time() {
    let many = 100_000;
    let started = Instant::now();
    for text in [
        format!("a{}b", " ".repeat(many)),
        format!("a{}", "#".repeat(many)),
        "a -".repeat(many),
        format!("a; '{}", "'\"".repeat(many)),
        format!("a; {}", "(".repeat(many)),
        format!("a[{}", "b,".repeat(many)),
        format!("a{}", "==1,".repeat(many)),
        format!("#{}", "coding:".repeat(many)),
        "a\\\n".repeat(many),
    ] {
        let _ = check_requirements(&text, false);
    }
    assert!(started.elapsed() < Duration::from_secs(10));
}
