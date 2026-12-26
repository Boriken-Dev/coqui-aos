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
    let digest = "a hash that is not an algorithm and a digest";
    let sha256 = "a hash that is not sha256: and 64 hexadecimal digits";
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
        ("pkg==1 --hash\n".to_owned(), false, digest, 1),
        ("pkg==1 --hash -r\n".to_owned(), false, digest, 1),
        ("pkg==1 --hash=sha256\n".to_owned(), false, digest, 1),
        (
            format!("pkg==1 --hash=md5:{}\n", "ab".repeat(16)),
            true,
            sha256,
            1,
        ),
        (
            format!("pkg==1{hash} --hash=sha256:abcd\n"),
            true,
            sha256,
            1,
        ),
        ("pkg (>=1\n".to_owned(), false, shape, 1),
        ("pkg >=1)\n".to_owned(), false, shape, 1),
        ("pkg[a,]\n".to_owned(), false, shape, 1),
        (
            "pkg; os_name == '${HOME}'\n".to_owned(),
            false,
            "a variable, which pip would expand",
            1,
        ),
        (
            "pkg; os_name == 'x' @ https://example.com/x.whl\n".to_owned(),
            false,
            shape,
            1,
        ),
        (
            "\u{feff}-r more.txt\n".to_owned(),
            false,
            "an option, and only requirements are read",
            1,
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
fn versions_in_parentheses_pass() {
    let text = "requests (>=2.0)\nrich[dev](>=13, <14) ; python_version >= '3.9'\nx ()\n";
    check_requirements(text, false).expect(text);
    check_requirements(&format!("requests (==2.0){}\n", hash()), true).expect("a lock");
}

#[test]
fn a_comment_naming_any_encoding_is_a_comment() {
    for encoding in ["ascii", "utf_8", "latin-1", "utf-7"] {
        for text in [
            format!("# coding: {encoding}\nx==1\n"),
            format!("#!/bin/true\n# -*- coding: {encoding} -*-\nx==1\n"),
        ] {
            check_requirements(&text, false).expect(&text);
        }
    }
}

#[test]
fn a_hash_after_a_space_and_any_algorithm_outside_a_lock_pass() {
    let spaced = format!("a==1 --hash sha256:{}\n", "0a".repeat(32));
    check_requirements(&spaced, false).expect(&spaced);
    check_requirements(&spaced, true).expect(&spaced);
    for text in [
        format!("a==1 --hash=sha512:{} --hash=md5:abcd\n", "ab".repeat(64)),
        "a==1 --hash=sha256:abcd\n".to_owned(),
    ] {
        check_requirements(&text, false).expect(&text);
    }
}

#[test]
fn empty_extras_pass() {
    check_requirements("foo[]\nbar[ ]>=1\n", false).expect("empty extras");
}

#[test]
fn a_marker_string_holds_any_character() {
    for text in [
        "a; platform_version == '/:;#@?[]{}$%^&|`~=+<>! x'\n",
        "a; platform_release == \"x@https://y\"\n",
        "a; os_name == \"it's\" and 'say \"hi\"' in platform_version\n",
    ] {
        check_requirements(text, false).expect(text);
    }
}

#[test]
fn a_leading_byte_order_mark_is_dropped() {
    for text in ["\u{feff}requests==2.32.3\n", "\u{feff}# tools\nrequests\n"] {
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
        format!("a ({}", ">=1,".repeat(many)),
        format!("a{}", " --hash".repeat(many)),
        format!("a; '{}", "@".repeat(many)),
    ] {
        let _ = check_requirements(&text, false);
    }
    assert!(started.elapsed() < Duration::from_secs(10));
}
