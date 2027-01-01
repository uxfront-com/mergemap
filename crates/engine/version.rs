/// The crates whose code answers a request. An adapter reports a version of its own, and
/// `crates/cli` only carries the streams.
pub const CRATES: [&str; 4] = [
    "crates/contracts",
    "crates/engine",
    "crates/languages/core",
    "crates/parsers/scip",
];
