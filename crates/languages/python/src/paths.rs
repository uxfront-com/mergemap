//! Paths of a repository, as text. They have `/` between their parts, and the root is `""`.

/// What a setting's path leads to from a folder, or nothing when it climbs out of the repository.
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

/// The path of a name in a folder.
pub fn within(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_owned()
    } else {
        format!("{folder}/{name}")
    }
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

/// Whether a path is a folder or inside of it.
pub fn is_inside(path: &str, folder: &str) -> bool {
    folder.is_empty()
        || path
            .strip_prefix(folder)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_a_setting_to_a_folder() {
        for (folder, name, expected) in [
            ("a/b", "./c", Some("a/b/c")),
            ("a/b", "../c/./d/", Some("a/c/d")),
            ("a", ".", Some("a")),
            ("a", "..", Some("")),
            ("a", "../..", None),
            ("a", "/b", None),
        ] {
            assert_eq!(join(folder, name).as_deref(), expected, "{folder} {name}");
        }
    }

    #[test]
    fn a_folder_holds_only_what_is_below_it() {
        for (path, folder, expected) in [
            ("src/a", "src", true),
            ("src", "src", true),
            ("srcs/a", "src", false),
            ("a", "", true),
        ] {
            assert_eq!(is_inside(path, folder), expected, "{path} {folder}");
        }
    }
}
