//! Writes `src/generated.rs` from the schemas, and fails when the committed file is stale.
//!
//! This file names no generated type, so it still compiles, and can rewrite the file, when a
//! schema change has left `src/generated.rs` behind.

use std::{collections::BTreeMap, fs, path::Path};

use serde_json::{Value, json};
use typify::{TypeSpace, TypeSpaceSettings};

const BANNER: &str = "// Generated from packages/contracts/schemas by tests/generated.rs. Change a schema, then run\n// `pnpm run generate`.\n";

/// The type name of a schema file: `review-path.schema.json` is `ReviewPath`.
fn type_name(file: &str) -> String {
    file.trim_end_matches(".schema.json")
        .split('-')
        .map(|word| word[..1].to_uppercase() + &word[1..])
        .collect()
}

/// Points every `$ref` at the one bundled document, since typify follows none into another file.
fn rewrite_refs(value: &mut Value) {
    match value {
        Value::Object(map) => {
            if let Some(Value::String(reference)) = map.get_mut("$ref") {
                *reference = match reference.split_once('#') {
                    Some((_, pointer)) => format!("#{pointer}"),
                    None => format!("#/$defs/{}", type_name(reference)),
                };
            }
            map.values_mut().for_each(rewrite_refs);
        }
        Value::Array(items) => items.iter_mut().for_each(rewrite_refs),
        _ => {}
    }
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn read_json(path: &Path) -> Value {
    serde_json::from_str(&read(path)).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn generate() -> String {
    let schemas = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/contracts/schemas");
    let mut files: Vec<String> = fs::read_dir(&schemas)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.ends_with(".schema.json"))
        .collect();
    files.sort();

    let mut definitions = BTreeMap::new();
    let mut define = |name: String, schema: Value| {
        assert!(
            definitions.insert(name.clone(), schema).is_none(),
            "two schemas define {name}"
        );
    };
    for file in &files {
        let mut schema = read_json(&schemas.join(file));
        rewrite_refs(&mut schema);
        let object = schema.as_object_mut().unwrap();
        object.remove("$id");
        object.remove("$schema");
        if let Some(Value::Object(shared)) = object.remove("$defs") {
            shared
                .into_iter()
                .for_each(|(name, shared)| define(name, shared));
        }
        // A file with a title is a record. `common.schema.json` has none: it only shares.
        if object.contains_key("title") {
            define(type_name(file), schema);
        }
    }

    let bundle = json!({
        "$schema": "http://json-schema.org/draft-07/schema#",
        "definitions": definitions,
    });
    let mut space = TypeSpace::new(&TypeSpaceSettings::default());
    space
        .add_root_schema(serde_json::from_value(bundle).unwrap())
        .unwrap();
    let types = prettyplease::unparse(&syn::parse2(space.to_stream().unwrap()).unwrap());

    let version = read_json(&schemas.join("version.json"));
    let schema_version = version["version"].as_str().unwrap();
    let protocol_version = version["protocol"].as_u64().unwrap();
    format!(
        "{BANNER}\npub const SCHEMA_VERSION: &str = {schema_version:?};\n\npub const PROTOCOL_VERSION: u32 = {protocol_version};\n\n{types}"
    )
}

// `pnpm run generate` sets UPDATE_GENERATED, which rewrites the file before the comparison.
#[test]
fn generated_types_match_the_schemas() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/generated.rs");
    let fresh = generate();
    if std::env::var_os("UPDATE_GENERATED").is_some() {
        fs::write(&path, &fresh).unwrap();
    }
    assert!(
        read(&path) == fresh,
        "crates/contracts/src/generated.rs is stale: run `pnpm run generate` and commit the result."
    );
}
