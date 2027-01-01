//! Gives the adapter a version that moves with its rules and its grammars: the crate's own and a fingerprint.

#[path = "../core/fingerprint.rs"]
mod fingerprint;
mod version;

use std::{
    io::{self, Write},
    path::Path,
};

use version::CRATES;

fn main() -> io::Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let mut cargo = io::stdout();
    for input in fingerprint::inputs(&CRATES) {
        writeln!(cargo, "cargo::rerun-if-changed=../../../{input}")?;
    }
    writeln!(
        cargo,
        "cargo::rustc-env=ADAPTER_VERSION={}+{}",
        env!("CARGO_PKG_VERSION"),
        fingerprint::fingerprint(&root, &CRATES)?
    )
}
