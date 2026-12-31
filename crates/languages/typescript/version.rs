/// The crates whose code decides what the adapter gives. `Cargo.lock` has the versions of the
/// grammars, and counts in every fingerprint.
pub const CRATES: [&str; 2] = ["crates/languages/typescript", "crates/parsers/tree-sitter"];
