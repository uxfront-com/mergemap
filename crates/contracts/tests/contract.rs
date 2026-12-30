//! The contract's example documents and its version check, read through the generated types.

use mergemap_contracts::{
    AnalyzerMessage, Anchor, AnchorState, AnchorTarget, ApiError, BehaviorChange, CheckRun,
    Codespace, Commit, Comparison, ContractError, Coverage, FileChange, FilePatch, Pattern,
    PullRequest, ReviewEvent, ReviewEventRequest, ReviewMark, ReviewPath, SCHEMA_VERSION, Side,
    SnapshotManifest, read_snapshot_manifest,
};
use serde_json::{Value, json};

macro_rules! example {
    ($name:literal) => {
        include_str!(concat!(
            "../../../packages/contracts/examples/",
            $name,
            ".json"
        ))
    };
}

/// One test for a record: its example deserializes, with and without a field this version
/// doesn't know, and serializes back to the same document.
macro_rules! example_deserializes {
    ($($test:ident: $record:ty = $name:literal;)*) => {$(
        #[test]
        fn $test() {
            let document: Value = serde_json::from_str(example!($name)).unwrap();
            let record: $record = serde_json::from_value(document.clone()).unwrap();
            assert_eq!(serde_json::to_value(&record).unwrap(), document);

            let mut later = document;
            later["addedLater"] = json!(1);
            serde_json::from_value::<$record>(later).unwrap();
        }
    )*};
}

example_deserializes! {
    analyzer_message_example_deserializes: AnalyzerMessage = "analyzer-message";
    anchor_example_deserializes: Anchor = "anchor";
    api_error_example_deserializes: ApiError = "api-error";
    behavior_change_example_deserializes: BehaviorChange = "behavior-change";
    behavior_change_removed_example_deserializes: BehaviorChange = "behavior-change-removed";
    check_run_example_deserializes: CheckRun = "check-run";
    codespace_example_deserializes: Codespace = "codespace";
    commit_example_deserializes: Commit = "commit";
    comparison_example_deserializes: Comparison = "comparison";
    coverage_example_deserializes: Coverage = "coverage";
    file_change_example_deserializes: FileChange = "file-change";
    file_patch_example_deserializes: FilePatch = "file-patch";
    file_patch_unavailable_example_deserializes: FilePatch = "file-patch-unavailable";
    pattern_example_deserializes: Pattern = "pattern";
    pull_request_example_deserializes: PullRequest = "pull-request";
    review_event_example_deserializes: ReviewEvent = "review-event";
    review_event_request_example_deserializes: ReviewEventRequest = "review-event-request";
    review_mark_example_deserializes: ReviewMark = "review-mark";
    review_path_example_deserializes: ReviewPath = "review-path";
    snapshot_manifest_example_deserializes: SnapshotManifest = "snapshot-manifest";
}

fn anchor() -> Value {
    serde_json::from_str(example!("anchor")).unwrap()
}

fn anchor_from(document: Value) -> Result<Anchor, serde_json::Error> {
    serde_json::from_value(document)
}

#[test]
fn anchor_rejects_a_line_range_with_no_blob_and_no_context_digest() {
    let mut no_digest = anchor();
    no_digest["target"]
        .as_object_mut()
        .unwrap()
        .remove("contextDigest");
    let error = anchor_from(no_digest.clone()).unwrap_err().to_string();
    assert!(error.contains("contextDigest"), "{error}");

    let mut no_blob = anchor();
    no_blob.as_object_mut().unwrap().remove("blob");
    let error = anchor_from(no_blob).unwrap_err().to_string();
    assert!(error.contains("missing field `blob`"), "{error}");

    no_digest.as_object_mut().unwrap().remove("blob");
    assert!(anchor_from(no_digest).is_err());
}

#[test]
fn anchor_accepts_a_deleted_line_a_file_comment_and_obsolete_evidence() {
    let mut deleted = anchor();
    deleted["target"]["side"] = json!("old");
    let target = anchor_from(deleted).unwrap().target;
    assert!(
        matches!(
            target,
            AnchorTarget::Lines {
                side: Side::Old,
                ..
            }
        ),
        "{target:?}"
    );

    let mut comment = anchor();
    comment["target"] = json!({ "kind": "file" });
    assert_eq!(anchor_from(comment).unwrap().target, AnchorTarget::File);

    let mut obsolete = anchor();
    obsolete["state"] = json!("obsolete");
    assert_eq!(anchor_from(obsolete).unwrap().state, AnchorState::Obsolete);
}

#[test]
fn a_value_outside_its_pattern_or_range_is_rejected() {
    for (pointer, value) in [
        ("/blob", json!("x")),
        ("/comparisonId", json!("")),
        ("/state", json!("stale")),
        ("/target/startLine", json!(0)),
        ("/target/contextDigest", json!("sha256:1")),
    ] {
        let mut document = anchor();
        *document.pointer_mut(pointer).unwrap() = value;
        assert!(anchor_from(document).is_err(), "{pointer}");
    }
}

fn manifest() -> Value {
    serde_json::from_str(example!("snapshot-manifest")).unwrap()
}

fn manifest_with_version(version: Value) -> String {
    let mut document = manifest();
    document["schemaVersion"] = version;
    document.to_string()
}

/// Reads the manifest example under a case of `incompatible-version.json`, and compares the
/// whole diagnostic with the message that file gives for it.
fn assert_incompatible(case: &str) {
    let cases: Value = serde_json::from_str(example!("incompatible-version")).unwrap();
    let version = cases[case]["schemaVersion"].as_str().unwrap();
    let error = read_snapshot_manifest(&manifest_with_version(json!(version))).unwrap_err();
    assert_eq!(error.to_string(), cases[case]["message"].as_str().unwrap());
    assert!(
        matches!(
            &error,
            ContractError::IncompatibleSchemaVersion { found, supported }
                if found == version && supported == SCHEMA_VERSION
        ),
        "{error:?}"
    );
}

#[test]
fn incompatible_major_version_newer() {
    assert_incompatible("newer");
}

#[test]
fn incompatible_major_version_older() {
    assert_incompatible("older");
}

#[test]
fn a_manifest_of_this_major_version_is_read() {
    let manifest = read_snapshot_manifest(example!("snapshot-manifest")).unwrap();
    assert_eq!(*manifest.schema_version, SCHEMA_VERSION);

    let mut later = self::manifest();
    later["schemaVersion"] = json!("4.7.3");
    later["addedLater"] = json!([]);
    read_snapshot_manifest(&later.to_string()).unwrap();
    read_snapshot_manifest(&manifest_with_version(json!("04.0.0"))).unwrap();
}

#[test]
fn the_version_check_comes_before_deserialization() {
    // Nothing but the version is valid here, and the diagnostic is still the version's.
    for (version, advice) in [
        ("5.0.0".to_owned(), "Update Mergemap to open it."),
        ("13.0.0".to_owned(), "Update Mergemap to open it."),
        ("05.0.0".to_owned(), "Update Mergemap to open it."),
        (
            format!("{}.0.0", "9".repeat(400)),
            "Update Mergemap to open it.",
        ),
        ("1.0.0".to_owned(), "Run the analysis again"),
    ] {
        let error = read_snapshot_manifest(&json!({ "schemaVersion": version }).to_string())
            .unwrap_err()
            .to_string();
        assert!(error.contains(advice), "{error}");
    }
}

#[test]
fn a_manifest_with_no_readable_version_is_invalid_not_incompatible() {
    let mut no_version = manifest();
    no_version.as_object_mut().unwrap().remove("schemaVersion");
    for json in [
        no_version.to_string(),
        manifest_with_version(json!(4)),
        manifest_with_version(json!("4")),
        manifest_with_version(json!("two")),
        manifest_with_version(json!("4.x.0")),
        manifest_with_version(json!("4.0.0-beta")),
        manifest_with_version(json!("-4.0.0")),
        manifest_with_version(json!(" 4.0.0")),
        manifest_with_version(json!("4.0.0\n")),
        manifest_with_version(json!("4.0.0.0")),
        manifest_with_version(json!(["4.0.0"])),
        "null".to_owned(),
        "\"4.0.0\"".to_owned(),
        "[]".to_owned(),
        String::new(),
        "{\"schemaVersion\": \"4.0.0\"".to_owned(),
    ] {
        let error = read_snapshot_manifest(&json).unwrap_err();
        assert!(
            matches!(error, ContractError::Invalid(_)),
            "{json}: {error:?}"
        );
    }
}

#[test]
fn an_invalid_manifest_of_this_version_says_what_is_wrong() {
    let mut document = manifest();
    document["comparison"]
        .as_object_mut()
        .unwrap()
        .remove("head");
    let error = read_snapshot_manifest(&document.to_string()).unwrap_err();
    assert_eq!(
        error.to_string(),
        "This isn't a valid snapshot manifest: missing field `head`."
    );
}

#[test]
fn a_major_version_is_compared_as_a_number_whatever_its_length() {
    let error = |found: &str| ContractError::IncompatibleSchemaVersion {
        found: found.to_owned(),
        supported: "10.2.0".to_owned(),
    };
    assert_eq!(
        error("9.0.0").to_string(),
        "This snapshot uses contract version 9.0.0, and this Mergemap reads version 10.x. Run the analysis again to write a snapshot this version can read."
    );
    assert!(
        error("11.0.0")
            .to_string()
            .ends_with("Update Mergemap to open it.")
    );
}
