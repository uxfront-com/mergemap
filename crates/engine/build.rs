//! Gives the engine a version that moves with its sources: the crate's own and a fingerprint.

mod version;

use std::{
    io::{self, Write},
    path::Path,
};

fn main() -> io::Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut cargo = io::stdout();
    for input in version::inputs() {
        writeln!(cargo, "cargo::rerun-if-changed=../../{input}")?;
    }
    writeln!(
        cargo,
        "cargo::rustc-env=ENGINE_VERSION={}+{}",
        env!("CARGO_PKG_VERSION"),
        version::fingerprint(&root)?
    )
}
