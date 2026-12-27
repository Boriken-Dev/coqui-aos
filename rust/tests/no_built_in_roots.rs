//! No certificate list is compiled into a program that uses this crate: servers are verified against the system's.

/// The lock file holds every package the crate can pull with any feature, on any target, so a dependency or a feature
/// that brings the list in shows here.
#[test]
fn the_lock_file_holds_no_built_in_certificate_list() {
    let lock = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.lock"))
        .expect("the crate's Cargo.lock");
    let holds = |package: &str| {
        lock.lines()
            .any(|line| line == format!("name = \"{package}\""))
    };
    assert!(holds("ureq"), "this is not the crate's lock file");
    assert!(
        !holds("webpki-roots"),
        "`cargo tree --target all --all-features -i webpki-roots` names who brings it in; ureq's `rustls` feature does"
    );
}
