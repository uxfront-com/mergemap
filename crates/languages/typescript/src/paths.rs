//! Paths of a repository, as text. They have `/` between their parts, and the root is `""`.

/// What a name leads to from a folder, or nothing when it climbs out of the repository.
pub fn join(folder: &str, name: &str) -> Option<String> {
    if name.starts_with('/') {
        return None;
    }
    let mut parts: Vec<&str> = folder.split('/').filter(|part| !part.is_empty()).collect();
    for part in name.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

/// The folder a path is in.
pub fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

pub fn name_of(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, name)| name)
}

/// A folder and each one above it, up to the root.
pub fn folders_from(folder: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(Some(folder), |folder| {
        (!folder.is_empty()).then(|| folder_of(folder))
    })
}

/// The rest of a path that is inside of a folder.
pub fn inside<'p>(path: &'p str, folder: &str) -> Option<&'p str> {
    if folder.is_empty() {
        return Some(path);
    }
    path.strip_prefix(folder)?.strip_prefix('/')
}

/// The folders TypeScript never looks into unless a pattern names them.
const PACKAGE_FOLDERS: [&str; 3] = ["node_modules", "bower_components", "jspm_packages"];

/// A pattern for paths, as `include` and `workspaces` have them: `*` and `?` stay inside of one
/// part, and `**` takes any number of parts.
pub struct Glob {
    parts: Vec<Vec<char>>,
    /// Whether a wildcard also takes hidden files and the folders of packages.
    takes_all: bool,
}

const ANY_PARTS: [char; 2] = ['*', '*'];

impl Glob {
    /// What an `include` names. A last part with no dot and no wildcard is a folder.
    pub fn included(pattern: &str) -> Self {
        let mut glob = Self::new(pattern);
        glob.takes_all = false;
        if !name_of(pattern).contains(['.', '*', '?']) {
            glob.parts.push(ANY_PARTS.to_vec());
        }
        glob
    }

    /// What an `exclude` names, with everything inside of it.
    pub fn excluded(pattern: &str) -> Self {
        let mut glob = Self::new(pattern);
        glob.parts.push(ANY_PARTS.to_vec());
        glob
    }

    pub fn new(pattern: &str) -> Self {
        let parts = pattern.split('/').filter(|part| !part.is_empty());
        Self {
            parts: parts.map(|part| part.chars().collect()).collect(),
            takes_all: true,
        }
    }

    pub fn matches(&self, path: &str) -> bool {
        let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
        let is_open = |part: &&str| {
            self.takes_all || !(part.starts_with('.') || PACKAGE_FOLDERS.contains(part))
        };
        matches(
            &self.parts,
            &parts,
            |pattern| *pattern == ANY_PARTS,
            is_open,
            |pattern, part| {
                if !pattern.contains(&'*') && !pattern.contains(&'?') {
                    return pattern.iter().copied().eq(part.chars());
                }
                let part_is_open = !matches!(pattern[0], '*' | '?') || is_open(part);
                let letters: Vec<char> = part.chars().collect();
                part_is_open
                    && matches(
                        pattern,
                        &letters,
                        |letter| *letter == '*',
                        |_| true,
                        |letter, other| *letter == '?' || letter == other,
                    )
            },
        )
    }
}

/// Whether a pattern takes every item. It goes back only to the last wildcard, which is enough, so
/// no pattern takes longer than its own length times that of the items.
fn matches<P, T>(
    pattern: &[P],
    items: &[T],
    is_wildcard: impl Fn(&P) -> bool,
    wildcard_takes: impl Fn(&T) -> bool,
    fits: impl Fn(&P, &T) -> bool,
) -> bool {
    let (mut at, mut item) = (0, 0);
    // What follows the last wildcard, and the first item that the wildcard doesn't take yet.
    let mut last: Option<(usize, usize)> = None;
    while item < items.len() {
        if pattern.get(at).is_some_and(&is_wildcard) {
            at += 1;
            last = Some((at, item));
        } else if pattern.get(at).is_some_and(|it| fits(it, &items[item])) {
            at += 1;
            item += 1;
        } else if let Some((after, taken)) = last
            && wildcard_takes(&items[taken])
        {
            at = after;
            item = taken + 1;
            last = Some((after, item));
        } else {
            return false;
        }
    }
    pattern[at..].iter().all(is_wildcard)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_a_name_to_a_folder() {
        for (folder, name, expected) in [
            ("a/b", "./c", Some("a/b/c")),
            ("a/b", "../c/./d/", Some("a/c/d")),
            ("a", "..", Some("")),
            ("", "a//b", Some("a/b")),
            ("a", "../..", None),
            ("", "../a", None),
            ("a", "/b", None),
        ] {
            assert_eq!(join(folder, name).as_deref(), expected, "{folder} {name}");
        }
    }

    #[test]
    fn matches_as_typescript_does() {
        for (pattern, path, expected) in [
            ("src", "src/a/b.ts", true),
            ("src", "srcs/a.ts", false),
            ("src/*", "src/a.ts", true),
            ("src/*", "src/a/b.ts", false),
            ("src/**/*", "src/a/b.ts", true),
            ("src/**/*", "src/.hidden/b.ts", false),
            ("**/*", "node_modules/a.ts", false),
            ("**/*", ".a.ts", false),
            (".vite/**/*", ".vite/a.ts", true),
            ("**/test/*.ts", "a/test/b/test/c.ts", true),
            ("a?c.ts", "abc.ts", true),
            ("a?c.ts", "ac.ts", false),
            ("src/a.ts", "src/a.ts", true),
        ] {
            let found = Glob::included(pattern).matches(path);
            assert_eq!(found, expected, "{pattern} {path}");
        }
        for (pattern, path, expected) in [
            ("dist", "dist/a/b.ts", true),
            ("**/*.test.ts", "src/a.test.ts", true),
            ("**/*.test.ts", "src/a.ts", false),
            ("**/node_modules", "a/node_modules/b.ts", true),
        ] {
            let found = Glob::excluded(pattern).matches(path);
            assert_eq!(found, expected, "not {pattern} {path}");
        }
    }

    #[test]
    fn a_pattern_of_wildcards_takes_no_longer_than_its_length() {
        let pattern = "*a".repeat(2_000) + "/" + &"**/a/".repeat(2_000) + "z";
        let path = "a".repeat(4_000) + "/" + &"a/".repeat(4_000) + "b";
        assert!(!Glob::excluded(&pattern).matches(&path));
    }
}
