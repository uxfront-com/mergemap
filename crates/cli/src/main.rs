//! Reads one analysis request from standard input and answers it on standard output.

use std::process::ExitCode;

fn main() -> ExitCode {
    // One entry for each language adapter. There is none yet, so every file keeps file-level
    // coverage.
    mergemap_cli::run(vec![])
}
