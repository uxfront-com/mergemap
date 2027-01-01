/// The crates whose code answers a request. An adapter reports a version of its own, and
/// `crates/cli` only carries the streams.
pub const CRATES: [&str; 5] = [
    "crates/contracts",
    "crates/engine",
    "crates/frameworks",
    "crates/languages/core",
    "crates/parsers/scip",
];
