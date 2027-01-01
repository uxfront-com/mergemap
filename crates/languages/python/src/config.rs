//! What a `pyproject.toml` says of its project: its name, what it depends on and where its modules
//! start. A setting with the wrong type reads as missing, since a repository can hold anything.

use serde::{Deserialize, Serialize};
use toml::{Table, Value};

/// The most source folders a project can name. Each import can be held against all of them.
const MOST_SOURCES: usize = 1000;

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct Config {
    /// Whether the file marks a project. One with only the settings of tools doesn't.
    pub is_project: bool,
    /// As [`normal`] gives it, like each dependency.
    pub name: Option<String>,
    /// In order, each once.
    pub dependencies: Vec<String>,
    /// The folders its modules start in, as written.
    pub sources: Vec<String>,
}

/// A text that isn't TOML.
#[derive(Debug)]
pub struct NotToml;

impl Config {
    pub fn read(text: &str) -> Result<Self, NotToml> {
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        let file = Value::Table(text.parse::<Table>().map_err(|_| NotToml)?);
        let at = |path: &[&str]| get(&file, path);
        let name = at(&["project", "name"]).or_else(|| at(&["tool", "poetry", "name"]));
        let sources = sources(&file);
        Ok(Self {
            is_project: [&["project"][..], &["build-system"], &["tool", "poetry"]]
                .iter()
                .any(|path| at(path).is_some()),
            name: name.and_then(Value::as_str).map(normal),
            dependencies: dependencies(&file),
            sources: if sources.len() > MOST_SOURCES {
                Vec::new()
            } else {
                sources
            },
        })
    }

    /// What a file that can't be read stands for: a project that says nothing of itself.
    pub fn unread() -> Self {
        Self {
            is_project: true,
            ..Self::default()
        }
    }
}

/// A project's name as it's compared: in lowercase, with `-`, `_` and `.` as equal.
pub fn normal(name: &str) -> String {
    name.to_lowercase().replace(['_', '.'], "-")
}

fn get<'v>(value: &'v Value, path: &[&str]) -> Option<&'v Value> {
    path.iter().try_fold(value, |value, key| value.get(key))
}

fn items(value: Option<&Value>) -> impl Iterator<Item = &Value> {
    value.and_then(Value::as_array).into_iter().flatten()
}

/// The values of a table, whatever their names are.
fn members(value: Option<&Value>) -> impl Iterator<Item = &Value> {
    let table = value.and_then(Value::as_table);
    table.into_iter().flat_map(Table::values)
}

fn dependencies(file: &Value) -> Vec<String> {
    // These hold lists of texts like `PyYAML>=6; python_version < "3.12"`.
    let standard = [
        &["project", "optional-dependencies"][..],
        &["dependency-groups"],
    ]
    .into_iter()
    .flat_map(|path| members(get(file, path)))
    .chain(get(file, &["project", "dependencies"]))
    .flat_map(|list| items(Some(list)))
    .filter_map(Value::as_str)
    .map(|requirement| {
        let is_name = |next: char| next.is_ascii_alphanumeric() || "-_.".contains(next);
        let requirement = requirement.trim_start();
        let end = requirement.find(|next| !is_name(next));
        &requirement[..end.unwrap_or(requirement.len())]
    });
    // And these hold tables, by the name of each dependency.
    let poetry = |key| get(file, &["tool", "poetry", key]);
    let groups = members(poetry("group")).filter_map(|group| group.get("dependencies"));
    let named = [poetry("dependencies"), poetry("dev-dependencies")]
        .into_iter()
        .flatten()
        .chain(groups)
        .filter_map(Value::as_table)
        .flat_map(Table::keys)
        .map(String::as_str);
    let mut found: Vec<String> = standard.chain(named).map(normal).collect();
    found.sort_unstable();
    found.dedup();
    found
}

fn sources(file: &Value) -> Vec<String> {
    let setuptools = |path: &[&str]| get(get(file, &["tool", "setuptools"])?, path);
    let packages = items(get(file, &["tool", "poetry", "packages"]));
    let python_path = get(file, &["tool", "pytest", "ini_options", "pythonpath"]);
    let named = items(setuptools(&["packages", "find", "where"]))
        .chain(setuptools(&["package-dir", ""]))
        .chain(packages.filter_map(|package| package.get("from")))
        .chain(items(python_path))
        .filter_map(Value::as_str);
    // pytest takes one text with spaces too.
    let in_one = python_path.and_then(Value::as_str).into_iter();
    named
        .chain(in_one.flat_map(str::split_whitespace))
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> Config {
        Config::read(text).unwrap()
    }

    #[test]
    fn reads_the_name_and_every_dependency() {
        let config = read(
            r#"
            [project]
            name = "My_Shop.Api"
            dependencies = [
                "PyYAML>=6; python_version < '3.12'", # A comment.
                " ruamel.yaml [extra] @ https://example.com/a.zip",
                7,
            ]
            optional-dependencies = { dev = ["pytest"], "all" = ["my-shop-api[dev]"] }
            [dependency-groups]
            lint = ["Ruff~=1.0", { include-group = "dev" }]
            "#,
        );
        assert!(config.is_project);
        assert_eq!(config.name.as_deref(), Some("my-shop-api"));
        let expected = ["my-shop-api", "pytest", "pyyaml", "ruamel-yaml", "ruff"];
        assert_eq!(config.dependencies, expected);

        let config = read(
            r#"
            [tool.poetry]
            name = "till"
            [tool.poetry.dependencies]
            python = "^3.12"
            billing = { path = "../billing" }
            [tool.poetry.dev-dependencies]
            black = "*"
            [tool.poetry.group.docs.dependencies]
            sphinx = "*"
            "#,
        );
        assert!(config.is_project);
        assert_eq!(config.name.as_deref(), Some("till"));
        let expected = ["billing", "black", "python", "sphinx"];
        assert_eq!(config.dependencies, expected);
    }

    #[test]
    fn reads_every_source_folder() {
        for (text, expected) in [
            (
                "[tool.setuptools.packages.find]\nwhere = ['lib', 'more']",
                vec!["lib", "more"],
            ),
            (
                "[tool.setuptools]\npackage-dir = { '' = 'lib' }",
                vec!["lib"],
            ),
            (
                "[tool.poetry]\npackages = [{ include = 'a', from = 'lib' }, { include = 'b' }]",
                vec!["lib"],
            ),
            (
                "[tool.pytest.ini_options]\npythonpath = ['lib', '.']",
                vec!["lib", "."],
            ),
            (
                "[tool.pytest.ini_options]\npythonpath = 'lib more'",
                vec!["lib", "more"],
            ),
        ] {
            assert_eq!(read(text).sources, expected, "{text}");
        }
        let sources = |count: usize| {
            let folders: Vec<String> = (0..count).map(|at| format!("'f{at}'")).collect();
            let list = folders.join(",");
            read(&format!("tool.pytest.ini_options.pythonpath = [{list}]")).sources
        };
        assert_eq!(sources(MOST_SOURCES).len(), MOST_SOURCES);
        assert!(sources(MOST_SOURCES + 1).is_empty());
    }

    #[test]
    fn only_some_settings_mark_a_project() {
        for (text, expected) in [
            ("[project]", true),
            ("[build-system]", true),
            ("[tool.poetry]", true),
            ("[tool.ruff]\nline-length = 100", false),
            ("", false),
            ("\u{feff}[project]", true),
        ] {
            assert_eq!(read(text).is_project, expected, "{text}");
        }
    }

    #[test]
    fn a_setting_of_the_wrong_type_reads_as_missing() {
        let text = "project = 1\ntool = { poetry = [], setuptools = { packages = ['a'] } }\n\
                    dependency-groups = { a = 'b', c = [[]] }";
        let config = read(text);
        assert_eq!(config.name, None);
        assert!(config.dependencies.is_empty());
        assert!(config.sources.is_empty());
        for text in ["[project", "a = 1\na = 2", &"a=[".repeat(100_000)] {
            assert!(Config::read(text).is_err());
        }
    }
}
