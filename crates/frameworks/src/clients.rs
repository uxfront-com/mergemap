//! What is an HTTP call, and where it leads.

use mergemap_language_core::{Call, FileFacts, Piece, Value};

use crate::{
    libraries,
    paths::{GAP, Path},
    routes::can_hold_routes,
};

/// The function of every browser and of Node, and the objects it can be called on.
const FETCH: &str = "fetch";
const GLOBALS: [&str; 2] = ["window", "globalThis"];

/// What `fetch` sends when nothing says so.
const DEFAULT_METHOD: &str = "GET";

/// The HTTP calls of one file.
#[derive(Debug, Default)]
pub struct Client {
    pub calls: Vec<HttpCall>,
    /// Whether it also makes calls with a library that isn't read.
    pub uses_library: bool,
    /// Whether it may make others that nothing here sees, like one of `fetch` under another name.
    pub may_hide: bool,
}

#[derive(Debug)]
pub struct HttpCall {
    /// Its position in the references of the file.
    pub reference: usize,
    /// In upper case, or nothing when it isn't written out.
    pub method: Option<String>,
    pub host: Host,
    pub path: Path,
    /// Whether nothing else in the file can be its `fetch`, like a parameter of that name.
    pub is_certain: bool,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Host {
    /// The one that the page came from, for an address that starts with `/`.
    Own,
    Named(String),
    Unknown,
}

impl Client {
    pub fn of(path: &str, facts: &FileFacts) -> Self {
        let mut found = Self {
            calls: Vec::new(),
            uses_library: libraries::of(facts).makes_calls,
            may_hide: false,
        };
        // Python has no `fetch`, so one there is some other function.
        if can_hold_routes(path) {
            return found;
        }
        let Some(calls) = &facts.calls else {
            return found;
        };
        let mentions = facts.mentions.as_ref();
        let is_mentioned = mentions.is_none_or(|it| it.contains(FETCH));
        found.may_hide = is_mentioned;
        for call in calls {
            if facts.references[call.reference].name.as_str() != FETCH {
                continue;
            }
            match &call.receiver {
                // A `fetch` of the file's own can add to the address whatever it likes.
                None if call.is_bound => found.uses_library = true,
                None => found.calls.push(HttpCall::of(call, !is_mentioned)),
                Some(Value::Name(name)) if GLOBALS.contains(&name.as_str()) => {
                    found.calls.push(HttpCall::of(call, !is_mentioned));
                }
                // It can be the same function, as on `self`, or one that only shares the name.
                Some(_) => found.may_hide = true,
            }
        }
        found
    }

    /// Whether it may make a call that isn't in `calls`.
    pub fn has_others(&self) -> bool {
        self.uses_library || self.may_hide
    }
}

impl HttpCall {
    fn of(call: &Call, is_certain: bool) -> Self {
        let mut arguments = call.arguments.iter().map(|it| &it.value);
        let (address, options) = (arguments.next(), arguments.next());
        let (method, host, path) = match address {
            Some(Value::Text(pieces)) if call.is_whole => {
                let (host, path) = address_of(pieces);
                (method_in(options), host, path)
            }
            _ => {
                // It can be a `Request`, which has a method of its own.
                let method = options.and_then(|options| method_in(Some(options)));
                let is_written = call.is_whole && names_a_method(options);
                (
                    method.filter(|_| is_written),
                    Host::Unknown,
                    Path::unknown(),
                )
            }
        };
        Self {
            reference: call.reference,
            method,
            host,
            path,
            is_certain,
        }
    }
}

fn names_a_method(options: Option<&Value>) -> bool {
    matches!(options, Some(Value::Fields { fields, .. }) if fields.iter().any(|(key, _)| key == "method"))
}

/// The method that the options of a `fetch` give it, or nothing when they don't say.
fn method_in(options: Option<&Value>) -> Option<String> {
    let Some(options) = options else {
        return Some(DEFAULT_METHOD.to_owned());
    };
    let Value::Fields { fields, is_whole } = options else {
        return None;
    };
    let mut named = fields.iter().filter(|(key, _)| key == "method");
    match (named.next(), named.next()) {
        // A spread can hold another method.
        _ if !is_whole => None,
        (None, _) => Some(DEFAULT_METHOD.to_owned()),
        (Some((_, Value::Text(pieces))), None) => match &pieces[..] {
            [Piece::Written(method)] => Some(method.to_ascii_uppercase()),
            _ => None,
        },
        _ => None,
    }
}

/// A text with a [`GAP`] for each value, or nothing when it holds one of its own.
pub fn with_gaps(pieces: &[Piece]) -> Option<String> {
    let mut text = String::new();
    for piece in pieces {
        match piece {
            Piece::Written(written) if written.contains(GAP) => return None,
            Piece::Written(written) => text.push_str(written),
            Piece::Unknown => text.push(GAP),
        }
    }
    Some(text)
}

fn address_of(pieces: &[Piece]) -> (Host, Path) {
    let Some(text) = with_gaps(pieces) else {
        return (Host::Unknown, Path::unknown());
    };
    let text = text.trim();
    let after_scheme = text.strip_prefix("//").or_else(|| {
        let (scheme, rest) = text.split_once("://")?;
        let is_scheme = !scheme.is_empty() && scheme.chars().all(|it| it.is_ascii_alphabetic());
        is_scheme.then_some(rest)
    });
    if let Some(rest) = after_scheme {
        let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        let (host, path) = rest.split_at(end);
        if host.contains(GAP) {
            return (Host::Unknown, after_unknown(rest));
        }
        return (Host::Named(host.to_ascii_lowercase()), Path::of_call(path));
    }
    if text.starts_with('/') {
        return (Host::Own, Path::of_call(text));
    }
    let first = text.split(['/', '?', '#']).next().unwrap_or_default();
    if !first.contains(GAP) && first.contains(':') {
        // `data:` and its like lead to no server.
        return (Host::Named(first.to_owned()), Path::of_call("/:/:"));
    }
    if text.starts_with(GAP) {
        return (Host::Unknown, after_unknown(text));
    }
    // It's relative to the page, which can be anywhere.
    let relative = text.trim_start_matches("./").trim_start_matches("../");
    (
        Host::Unknown,
        Path::unknown().then(&Path::of_call(relative)),
    )
}

/// What is known after a start that isn't: the segments after the first slash.
fn after_unknown(text: &str) -> Path {
    let written = text.split(['?', '#']).next().unwrap_or_default();
    match written.find('/') {
        Some(slash) => Path::unknown().then(&Path::of_call(&written[slash..])),
        None => Path::unknown(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> (Host, Path) {
        let mut pieces = Vec::new();
        for (at, part) in text.split(GAP).enumerate() {
            pieces.extend((at > 0).then_some(Piece::Unknown));
            pieces.extend((!part.is_empty()).then(|| Piece::Written(part.to_owned())));
        }
        address_of(&pieces)
    }

    #[test]
    fn an_address_has_a_host_and_a_path() {
        let named = |host: &str| Host::Named(host.to_owned());
        let ending = |path: &str| Path::unknown().then(&Path::of_call(path));
        for (address, host, path) in [
            ("/jobs/\0?a=b", Host::Own, Path::of_call("/jobs/\0")),
            (
                "https://API.example.com/jobs",
                named("api.example.com"),
                Path::of_call("/jobs"),
            ),
            (
                "http://localhost:80",
                named("localhost:80"),
                Path::of_call("/"),
            ),
            ("//example.com?a", named("example.com"), Path::of_call("/")),
            ("\0/jobs/\0", Host::Unknown, ending("/jobs/\0")),
            ("\0jobs/7", Host::Unknown, ending("/7")),
            ("\0?a=/b", Host::Unknown, Path::unknown()),
            ("https://\0/jobs", Host::Unknown, ending("/jobs")),
            ("https://a.\0.com/jobs", Host::Unknown, ending("/jobs")),
            ("jobs/7", Host::Unknown, ending("/jobs/7")),
            ("../jobs", Host::Unknown, ending("/jobs")),
            (
                "data:text/plain,a",
                named("data:text"),
                Path::of_call("/:/:"),
            ),
            ("", Host::Unknown, ending("")),
        ] {
            assert_eq!(read(address), (host, path), "{address:?}");
        }
    }

    #[test]
    fn a_method_is_get_unless_something_else_is_written() {
        let text = |it: &str| Value::Text(vec![Piece::Written(it.to_owned())]);
        let fields = |fields: &[(&str, Value)], is_whole| Value::Fields {
            fields: fields
                .iter()
                .map(|(key, value)| ((*key).to_owned(), value.clone()))
                .collect(),
            is_whole,
        };
        for (options, method) in [
            (None, Some("GET")),
            (Some(fields(&[("body", Value::Unknown)], true)), Some("GET")),
            (
                Some(fields(&[("method", text("post"))], true)),
                Some("POST"),
            ),
            (Some(fields(&[("method", text("POST"))], false)), None),
            (Some(fields(&[], false)), None),
            (
                Some(fields(
                    &[("method", Value::Name("method".to_owned()))],
                    true,
                )),
                None,
            ),
            (Some(Value::Name("options".to_owned())), None),
        ] {
            assert_eq!(
                method_in(options.as_ref()).as_deref(),
                method,
                "{options:?}"
            );
        }
    }
}
