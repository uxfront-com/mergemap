/// The crates whose code decides what the adapter gives. `Cargo.lock` has the versions of the
/// grammar and the TOML reader, and counts in every fingerprint.
pub const CRATES: [&str; 2] = ["crates/languages/python", "crates/parsers/tree-sitter"];
