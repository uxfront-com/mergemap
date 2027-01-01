//! Reads one analysis request from standard input and answers it on standard output.

use std::process::ExitCode;

use mergemap_language_python::Python;
use mergemap_language_typescript::TypeScript;

fn main() -> ExitCode {
    // One entry for each language adapter. A file that none of them reads keeps file-level
    // coverage.
    mergemap_cli::run(vec![
        Box::new(Python::default()),
        Box::new(TypeScript::default()),
    ])
}
