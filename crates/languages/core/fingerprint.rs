//! The fingerprint of the crates that decide a result. The `build.rs` of the engine and of each
//! language adapter puts one in its version, from the `CRATES` in the `version.rs` beside it.

use std::{
    fs,
    hash::{DefaultHasher, Hasher},
    io,
    path::{Path, PathBuf},
};

/// What the fingerprint reads, from the root of the repository: each crate's manifest and its
/// `src` folder, and the versions of the dependencies.
pub fn inputs(crates: &[&str]) -> Vec<String> {
    let of_crates = crates
        .iter()
        .flat_map(|name| [format!("{name}/Cargo.toml"), format!("{name}/src")]);
    of_crates.chain(["Cargo.lock".to_owned()]).collect()
}

/// 16 hex digits that change with the content or the path of any input.
pub fn fingerprint(root: &Path, crates: &[&str]) -> io::Result<String> {
    let mut files = Vec::new();
    for input in inputs(crates) {
        list(root, Path::new(&input), &mut files)?;
    }
    digest(root, files)
}

/// The fingerprint of some files, in any order, since each disk lists a folder in its own.
pub fn digest(root: &Path, mut files: Vec<PathBuf>) -> io::Result<String> {
    files.sort();
    // Its algorithm is fixed for one Rust version, which the repository pins.
    let mut hasher = DefaultHasher::new();
    for file in files {
        let path = file.to_string_lossy();
        for part in [path.as_bytes(), &fs::read(root.join(&file))?] {
            // Each length first, so no two lists of files give the same bytes.
            hasher.write(&(part.len() as u64).to_le_bytes());
            hasher.write(part);
        }
    }
    Ok(format!("{:016x}", hasher.finish()))
}

/// Adds a file, or every `.rs` file under a folder.
fn list(root: &Path, path: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    if !root.join(path).is_dir() {
        files.push(path.to_owned());
        return Ok(());
    }
    for entry in fs::read_dir(root.join(path))? {
        let child = path.join(entry?.file_name());
        if root.join(&child).is_dir() || child.extension().is_some_and(|it| it == "rs") {
            list(root, &child, files)?;
        }
    }
    Ok(())
}
