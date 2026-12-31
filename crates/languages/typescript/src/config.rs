//! The settings of a JSON file that decide where an import leads: those of a `tsconfig.json`, or of
//! any file it extends, and those of a `package.json`.
//!
//! A JSON file can be large, so only these settings are ever built. One with the wrong type reads as
//! missing, since a repository can hold anything.

use std::{
    collections::{HashMap, HashSet},
    fmt,
};

use serde::{
    Deserialize, Deserializer, Serialize,
    de::{DeserializeOwned, MapAccess, Visitor},
};
use serde_json::value::RawValue;

/// The most aliases, patterns and references a config can have, and the most patterns in the
/// `exports` of a package. Each import can be held against all of them.
const MOST_SETTINGS: usize = 1000;

/// The most targets one entry of `exports` can name, and how deep its conditions can go.
const MOST_TARGETS: usize = 100;
const DEEPEST_CONDITION: usize = 16;

/// The conditions of an `exports` that can lead to a source file.
const CONDITIONS: [&str; 8] = [
    "types",
    "source",
    "import",
    "require",
    "node",
    "module",
    "development",
    "default",
];

/// Where a package's main file can be, the best place first.
const MAIN_FIELDS: [&str; 5] = ["types", "typings", "source", "module", "main"];

const DEPENDENCY_FIELDS: [&str; 4] = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
];

/// What a config file sets itself. Its paths are as written.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default)]
pub struct Config {
    pub extends: Vec<String>,
    pub files: Option<Vec<String>>,
    pub include: Option<Vec<String>>,
    pub exclude: Option<Vec<String>>,
    pub references: Vec<String>,
    pub base_url: Option<String>,
    pub paths: Option<Vec<(String, Vec<String>)>>,
    pub out_dir: Option<String>,
    pub declaration_dir: Option<String>,
    pub root_dir: Option<String>,
}

/// What a `package.json` says of its package.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default)]
pub struct Package {
    pub name: Option<String>,
    /// Where its main file can be, without `exports`.
    pub mains: Vec<String>,
    /// The targets of each entry, in the order written.
    pub exports: Option<Vec<(String, Vec<String>)>>,
    pub imports: Vec<(String, Vec<String>)>,
    pub dependencies: Vec<(String, Origin)>,
    pub workspaces: Vec<String>,
}

/// Where a `package.json` says a dependency comes from.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum Origin {
    /// This repository, by `workspace:`.
    Workspace,
    /// A path on this machine, like `file:../other`.
    Path,
    Outside,
}

/// A text that isn't JSON, even with comments and trailing commas.
#[derive(Debug)]
pub struct NotJson;

impl Config {
    pub fn read(text: &str) -> Result<Self, NotJson> {
        let text = plain_json(text);
        let settings = Object::whole(&text)?;
        let options = settings.object("compilerOptions");
        let config = Self {
            extends: settings.texts("extends").unwrap_or_default(),
            files: settings.texts("files"),
            include: settings.texts("include"),
            exclude: settings.texts("exclude"),
            references: settings
                .items("references")
                .into_iter()
                .filter_map(|reference| Object::read(reference)?.text("path"))
                .collect(),
            base_url: options.text("baseUrl"),
            paths: options.get("paths").and_then(Object::read).map(|paths| {
                let targets = |raw| texts(raw).unwrap_or_default();
                paths.map_values(targets)
            }),
            out_dir: options.text("outDir"),
            declaration_dir: options.text("declarationDir"),
            root_dir: options.text("rootDir"),
        };
        Ok(if config.size() > MOST_SETTINGS {
            Self::default()
        } else {
            config
        })
    }

    fn size(&self) -> usize {
        let patterns = [&self.files, &self.include, &self.exclude];
        let patterns = patterns.into_iter().flatten().map(Vec::len);
        let aliases = self.paths.iter().flatten();
        self.extends.len()
            + self.references.len()
            + patterns.sum::<usize>()
            + aliases.map(|(_, targets)| 1 + targets.len()).sum::<usize>()
    }
}

impl Package {
    pub fn read(text: &str) -> Result<Self, NotJson> {
        let text = plain_json(text);
        let settings = Object::whole(&text)?;
        let workspaces = settings
            .texts("workspaces")
            .or_else(|| settings.object("workspaces").texts("packages"));
        Ok(Self {
            name: settings.text("name"),
            mains: MAIN_FIELDS
                .iter()
                .filter_map(|field| settings.text(field))
                .collect(),
            exports: settings.get("exports").map(exports),
            imports: few_patterns(settings.object("imports").map_values(targets)),
            dependencies: DEPENDENCY_FIELDS
                .iter()
                .flat_map(|field| settings.object(field).0)
                .map(|(name, raw)| (name, origin(read(raw))))
                .collect(),
            workspaces: workspaces
                .filter(|patterns| patterns.len() <= MOST_SETTINGS)
                .unwrap_or_default(),
        })
    }
}

/// Each entry of an `exports` by its name. One with no names is the main entry alone.
fn exports(raw: &RawValue) -> Vec<(String, Vec<String>)> {
    match Object::read(raw) {
        Some(entries) if entries.0.iter().any(|(key, _)| key.starts_with('.')) => {
            few_patterns(entries.map_values(targets))
        }
        _ => vec![(".".to_owned(), targets(raw))],
    }
}

fn few_patterns(entries: Vec<(String, Vec<String>)>) -> Vec<(String, Vec<String>)> {
    let patterns = entries.iter().filter(|(key, _)| key.contains('*'));
    if patterns.count() > MOST_SETTINGS {
        return Vec::new();
    }
    entries
}

/// The paths an entry of `exports` or `imports` can lead to, in the order written.
fn targets(raw: &RawValue) -> Vec<String> {
    let mut found = Vec::new();
    add_targets(raw, 0, &mut found);
    found
}

fn add_targets(raw: &RawValue, depth: usize, found: &mut Vec<String>) {
    if depth > DEEPEST_CONDITION || found.len() >= MOST_TARGETS {
        return;
    }
    if let Some(target) = read::<String>(raw) {
        // Any other target is a package, and no path of this one.
        if target.starts_with("./") {
            found.push(target);
        }
    } else if let Some(conditions) = Object::read(raw) {
        for (condition, target) in &conditions.0 {
            if CONDITIONS.contains(&condition.as_str()) {
                add_targets(target, depth + 1, found);
            }
        }
    } else {
        for target in read::<Vec<&RawValue>>(raw).unwrap_or_default() {
            add_targets(target, depth + 1, found);
        }
    }
}

/// What a dependency's range says. One that isn't a text says nothing of this repository.
fn origin(range: Option<String>) -> Origin {
    let range = range.unwrap_or_default();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|prefix| range.starts_with(prefix));
    if starts(&["workspace:"]) {
        Origin::Workspace
    } else if starts(&["file:", "link:", "portal:", "./", "../", "/", "~/"]) {
        Origin::Path
    } else {
        Origin::Outside
    }
}

/// The members of an object, each value still as text.
#[derive(Default)]
struct Object<'t>(Vec<(String, &'t RawValue)>);

impl<'t> Object<'t> {
    /// The object a whole file holds. A file with any other JSON has no settings.
    fn whole(text: &'t str) -> Result<Self, NotJson> {
        let raw: &RawValue = serde_json::from_str(text).map_err(|_| NotJson)?;
        Ok(Self::read(raw).unwrap_or_default())
    }

    fn read(raw: &'t RawValue) -> Option<Self> {
        serde_json::from_str(raw.get()).ok()
    }

    /// A member that is there more than once has its last value, as in JavaScript.
    fn get(&self, key: &str) -> Option<&'t RawValue> {
        let mut members = self.0.iter().rev();
        let (_, raw) = members.find(|(name, _)| name == key)?;
        Some(raw).copied().filter(|raw| raw.get() != "null")
    }

    fn object(&self, key: &str) -> Self {
        self.get(key).and_then(Self::read).unwrap_or_default()
    }

    fn text(&self, key: &str) -> Option<String> {
        self.get(key).and_then(read)
    }

    fn items(&self, key: &str) -> Vec<&'t RawValue> {
        let items = self.get(key).map(|raw| serde_json::from_str(raw.get()));
        items.and_then(Result::ok).unwrap_or_default()
    }

    fn texts(&self, key: &str) -> Option<Vec<String>> {
        self.get(key).and_then(texts)
    }

    /// Each member once, in the order written.
    fn map_values<T>(self, value: impl Fn(&'t RawValue) -> T) -> Vec<(String, T)> {
        let last: HashMap<_, _> = self.0.iter().cloned().collect();
        let mut seen = HashSet::new();
        let mut members = self.0;
        members.retain(|(key, _)| seen.insert(key.clone()));
        let values = members.into_iter().map(|(key, _)| {
            let raw = last[&key];
            (key, value(raw))
        });
        values.collect()
    }
}

impl<'de: 't, 't> Deserialize<'de> for Object<'t> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Members;
        impl<'de> Visitor<'de> for Members {
            type Value = Vec<(String, &'de RawValue)>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut members = Vec::new();
                while let Some(member) = map.next_entry()? {
                    members.push(member);
                }
                Ok(members)
            }
        }
        deserializer.deserialize_map(Members).map(Object)
    }
}

/// One text or a list of them.
fn texts(raw: &RawValue) -> Option<Vec<String>> {
    read(raw).or_else(|| read(raw).map(|text| vec![text]))
}

fn read<'t, T: Deserialize<'t>>(raw: &'t RawValue) -> Option<T> {
    serde_json::from_str(raw.get()).ok()
}

/// What `extract` keeps of a file for `resolve`: nothing when there is nothing to say.
pub fn write<T: Default + PartialEq + Serialize>(settings: &T) -> String {
    if *settings == T::default() {
        return String::new();
    }
    serde_json::to_string(settings).expect("settings are plain data")
}

/// Reads what [`write`] gave.
pub fn read_back<T: Default + DeserializeOwned>(settings: &str) -> T {
    if settings.is_empty() {
        return T::default();
    }
    serde_json::from_str(settings).expect("this adapter wrote it")
}

/// The text without its byte order mark, its comments and its trailing commas.
fn plain_json(text: &str) -> String {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut plain = String::with_capacity(text.len());
    // The last comma, while nothing but space and comments has come after it.
    let mut comma = None;
    let mut rest = text;
    while let Some(next) = rest.chars().next() {
        let length = if rest.starts_with("//") {
            rest.find('\n').unwrap_or(rest.len())
        } else if let Some(comment) = rest.strip_prefix("/*") {
            comment.find("*/").map_or(rest.len(), |end| end + 4)
        } else {
            let length = match next {
                '"' => string_length(rest),
                _ => next.len_utf8(),
            };
            if let (']' | '}', Some(at)) = (next, comma) {
                plain.replace_range(at..=at, " ");
            }
            if next == ',' {
                comma = Some(plain.len());
            } else if !next.is_ascii_whitespace() {
                comma = None;
            }
            plain.push_str(&rest[..length]);
            length
        };
        rest = &rest[length..];
    }
    plain
}

/// How long the string is that a text starts with, its quotes included.
fn string_length(text: &str) -> usize {
    let mut is_escaped = false;
    let end = text.bytes().skip(1).position(|byte| {
        let ends = byte == b'"' && !is_escaped;
        is_escaped = byte == b'\\' && !is_escaped;
        ends
    });
    end.map_or(text.len(), |end| end + 2)
}
