/// The crates whose code answers a request. An adapter reports a version of its own, and
/// `crates/cli` only carries the streams.
pub const CRATES: [&str; 3] = ["crates/contracts", "crates/engine", "crates/languages/core"];
