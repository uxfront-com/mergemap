//! The review contract's Rust types, generated from the JSON Schemas in `packages/contracts`,
//! and the version check a reader runs before it trusts a snapshot.

use std::fmt;

use serde_json::Value;

#[rustfmt::skip]
mod generated;

pub use generated::*;

/// Why a document isn't a record this crate can read.
#[derive(Debug)]
pub enum ContractError {
    /// The document was written under another major version of the contract.
    IncompatibleSchemaVersion {
        /// The version the document was written under.
        found: String,
        /// The version this crate reads.
        supported: String,
    },
    /// The document isn't JSON, or isn't the record it was read as.
    Invalid(serde_json::Error),
}

impl fmt::Display for ContractError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::IncompatibleSchemaVersion { found, supported } => {
                let reads = major_of(supported).unwrap_or(supported);
                let advice = if is_later(major_of(found).unwrap_or(found), reads) {
                    "Update Mergemap to open it."
                } else {
                    "Run the analysis again to write a snapshot this version can read."
                };
                write!(
                    f,
                    "This snapshot uses contract version {found}, and this Mergemap reads version {reads}.x. {advice}"
                )
            }
            Self::Invalid(error) => write!(f, "This isn't a valid snapshot manifest: {error}."),
        }
    }
}

impl std::error::Error for ContractError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::IncompatibleSchemaVersion { .. } => None,
            Self::Invalid(error) => Some(error),
        }
    }
}

/// The major version of a `schemaVersion`, with no leading zero, or nothing when it isn't a
/// version.
fn major_of(version: &str) -> Option<&str> {
    let numbers: Vec<&str> = version.split('.').collect();
    let is_number =
        |number: &&str| !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit());
    if numbers.len() != 3 || !numbers.iter().all(is_number) {
        return None;
    }
    let major = numbers[0].trim_start_matches('0');
    Some(if major.is_empty() { "0" } else { major })
}

/// Whether one major version, as its digits, is later than another.
fn is_later(major: &str, other: &str) -> bool {
    (major.len(), major) > (other.len(), other)
}

/// Reads a snapshot manifest. The version check comes first, so a manifest from another major
/// version gets the version diagnostic and not a deserialization error.
pub fn read_snapshot_manifest(json: &str) -> Result<SnapshotManifest, ContractError> {
    let document: Value = serde_json::from_str(json).map_err(ContractError::Invalid)?;
    if let Some(found) = document.get("schemaVersion").and_then(Value::as_str)
        && let Some(major) = major_of(found)
        && Some(major) != major_of(SCHEMA_VERSION)
    {
        return Err(ContractError::IncompatibleSchemaVersion {
            found: found.to_owned(),
            supported: SCHEMA_VERSION.to_owned(),
        });
    }
    serde_json::from_value(document).map_err(ContractError::Invalid)
}
