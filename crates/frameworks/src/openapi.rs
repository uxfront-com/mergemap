//! Reading an OpenAPI document: the operations it names, each with its place in the text.
//!
//! The author of a change writes it, so it's read by events, with a limit on how deep and how long
//! it can be. No alias and no `$ref` is followed: what is behind one counts as not read.

use std::collections::HashSet;

use mergemap_language_core::ByteSpan;
use saphyr_parser::{Event, Parser, Span, StrInput};

use crate::paths::Path;

/// How deep a document can be, in maps and lists.
const DEEPEST: usize = 128;
/// How many events it can have. GitHub's own has 617,902.
const MOST_EVENTS: usize = 2_000_000;

/// The most servers of one list. Each operation takes its path on each of them.
const MOST_SERVERS: usize = 16;

/// How many bytes the addresses of all its operations can have. Each operation has its path on every
/// server, so a short text can give very many.
const MOST_ADDRESS_BYTES: usize = 8 * 1024 * 1024;

const EXTENSIONS: [&str; 3] = [".json", ".yaml", ".yml"];
/// The key that says what the document is, and the one of the versions before 3.
const KEY: &str = "openapi";
const OLD_KEY: &str = "swagger";
/// The start of every version that is read.
const VERSION: &str = "3.";

const METHODS: [&str; 8] = [
    "get", "put", "post", "delete", "options", "head", "patch", "trace",
];

/// What a text is as an API specification.
#[derive(Debug)]
pub enum Reading {
    /// Something else.
    Other,
    /// It can't be read, and nothing in it says that it's one.
    Broken,
    NotValid,
    OtherVersion,
    Read(Specification),
}

#[derive(Debug)]
pub struct Specification {
    pub operations: Vec<Operation>,
    /// Every host that it names.
    pub hosts: HashSet<String>,
    /// Whether all its operations are here, and none is in another document.
    pub is_whole: bool,
}

#[derive(Debug)]
pub struct Operation {
    /// In upper case.
    pub method: String,
    /// The path as the document writes it.
    pub template: String,
    /// The place of its method.
    pub span: ByteSpan,
    /// Its path on each server it has, and the server's host when that is written out.
    pub addresses: Vec<(Option<String>, Path)>,
}

/// Whether a file of this path can be a specification.
pub fn can_be_specification(path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    EXTENSIONS.iter().any(|it| path.ends_with(it))
}

/// Whether the path alone says that the file is one.
pub fn is_named_specification(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
    can_be_specification(path) && [KEY, OLD_KEY].iter().any(|it| name.contains(it))
}

impl Reading {
    pub fn of(text: &str) -> Self {
        if !has_key(text) {
            return Self::Other;
        }
        let mut reader = Reader {
            parser: Parser::new_from_str(text),
            depth: 0,
            events: 0,
            version: None,
            servers: None,
            items: Vec::new(),
            is_whole: true,
        };
        let is_read = reader.document().is_ok();
        match &reader.version {
            None if is_read => Self::Other,
            None => Self::Broken,
            Some(false) => Self::OtherVersion,
            Some(true) if is_read => Self::Read(reader.finish(text)),
            Some(true) => Self::NotValid,
        }
    }

    /// Whether the text says that it's a specification, readable or not.
    pub fn is_specification(&self) -> bool {
        !matches!(self, Self::Other | Self::Broken)
    }
}

/// Whether one of the two words is somewhere a key, so most files aren't parsed at all.
fn has_key(text: &str) -> bool {
    [KEY, OLD_KEY].iter().any(|key| {
        text.match_indices(key).any(|(at, _)| {
            let after = text[at + key.len()..].trim_start_matches(['"', '\'']);
            after.trim_start().starts_with(':')
        })
    })
}

/// Why a document stopped being read.
struct Unreadable;

type Step<T> = Result<T, Unreadable>;

/// A server of the document, a path or an operation. Nothing for one that isn't written out.
type Server = Option<String>;

struct Found {
    method: &'static str,
    /// In characters, as the parser counts.
    place: (usize, usize),
    servers: Option<Vec<Server>>,
}

struct Item {
    template: String,
    servers: Option<Vec<Server>>,
    operations: Vec<Found>,
}

struct Reader<'t> {
    parser: Parser<'t, StrInput<'t>>,
    depth: usize,
    events: usize,
    /// Whether the version is one that is read, once the document names it.
    version: Option<bool>,
    servers: Option<Vec<Server>>,
    items: Vec<Item>,
    is_whole: bool,
}

impl<'t> Reader<'t> {
    fn next(&mut self) -> Step<(Event<'t>, Span)> {
        let Some(Ok((event, span))) = self.parser.next_event() else {
            return Err(Unreadable);
        };
        self.events += 1;
        match event {
            Event::MappingStart(..) | Event::SequenceStart(..) => self.depth += 1,
            Event::MappingEnd | Event::SequenceEnd => self.depth -= 1,
            _ => {}
        }
        if self.depth > DEEPEST || self.events > MOST_EVENTS {
            return Err(Unreadable);
        }
        Ok((event, span))
    }

    fn document(&mut self) -> Step<()> {
        // The start of the stream, then of the document.
        self.next()?;
        if matches!(self.next()?.0, Event::StreamEnd) {
            return Ok(());
        }
        let (first, _) = self.next()?;
        if matches!(first, Event::MappingStart(..)) {
            self.root()?;
        } else {
            self.skip_rest_of(&first)?;
        }
        // The rest has to be there too, and a second document isn't of the same API.
        loop {
            match self.next()?.0 {
                Event::StreamEnd => return Ok(()),
                Event::DocumentStart(_) => return Err(Unreadable),
                _ => {}
            }
        }
    }

    fn root(&mut self) -> Step<()> {
        while let Some((key, _)) = self.key()? {
            match key.as_str() {
                KEY | OLD_KEY => {
                    let (value, _) = self.next()?;
                    if let Event::Scalar(value, ..) = &value {
                        let is_read = key == KEY && value.starts_with(VERSION);
                        self.version = Some(is_read && self.version != Some(false));
                    } else {
                        self.skip_rest_of(&value)?;
                    }
                }
                "servers" => self.servers = Some(self.servers()?),
                "paths" => self.paths()?,
                _ => {
                    // A merged map can hold any of the keys above.
                    self.is_whole &= key != "<<";
                    self.skip()?;
                }
            }
        }
        Ok(())
    }

    /// The next key of a map, or nothing at its end. A key that is no text is an empty one.
    fn key(&mut self) -> Step<Option<(String, Span)>> {
        let (event, span) = self.next()?;
        Ok(match event {
            Event::MappingEnd => None,
            Event::Scalar(key, ..) => Some((key.into_owned(), span)),
            other => {
                self.skip_rest_of(&other)?;
                Some((String::new(), span))
            }
        })
    }

    fn skip(&mut self) -> Step<()> {
        let (event, _) = self.next()?;
        self.skip_rest_of(&event)
    }

    /// Goes past what an event started.
    fn skip_rest_of(&mut self, event: &Event<'_>) -> Step<()> {
        if !matches!(event, Event::MappingStart(..) | Event::SequenceStart(..)) {
            return Ok(());
        }
        let outside = self.depth - 1;
        while self.depth > outside {
            self.next()?;
        }
        Ok(())
    }

    /// Whether the next value is a map, which is then open. Any other is skipped, and an alias holds
    /// something that isn't read.
    fn opens_map(&mut self) -> Step<bool> {
        let (event, _) = self.next()?;
        if matches!(event, Event::MappingStart(..)) {
            return Ok(true);
        }
        self.is_whole &= !matches!(event, Event::Alias(_));
        self.skip_rest_of(&event)?;
        Ok(false)
    }

    fn servers(&mut self) -> Step<Vec<Server>> {
        let (event, _) = self.next()?;
        if !matches!(event, Event::SequenceStart(..)) {
            self.skip_rest_of(&event)?;
            return Ok(vec![None]);
        }
        let mut servers = Vec::new();
        loop {
            let (event, _) = self.next()?;
            match event {
                Event::SequenceEnd => break,
                Event::MappingStart(..) => {
                    let mut url = None;
                    while let Some((key, _)) = self.key()? {
                        let (value, _) = self.next()?;
                        match &value {
                            Event::Scalar(value, ..) if key == "url" => {
                                url = Some(value.to_string());
                            }
                            other => self.skip_rest_of(other)?,
                        }
                    }
                    servers.push(url);
                }
                other => {
                    self.skip_rest_of(&other)?;
                    servers.push(None);
                }
            }
        }
        if servers.len() > MOST_SERVERS {
            servers.truncate(MOST_SERVERS);
            self.is_whole = false;
        }
        // An empty list is the same as none.
        if servers.is_empty() {
            servers.push(Some("/".to_owned()));
        }
        Ok(servers)
    }

    fn paths(&mut self) -> Step<()> {
        if !self.opens_map()? {
            return Ok(());
        }
        while let Some((template, _)) = self.key()? {
            if !template.starts_with('/') {
                self.is_whole &= !["$ref", "<<"].contains(&template.as_str());
                self.skip()?;
            } else if self.opens_map()? {
                let item = self.item(template)?;
                self.items.push(item);
            }
        }
        Ok(())
    }

    fn item(&mut self, template: String) -> Step<Item> {
        let mut item = Item {
            template,
            servers: None,
            operations: Vec::new(),
        };
        while let Some((key, place)) = self.key()? {
            if key == "servers" {
                item.servers = Some(self.servers()?);
            } else if let Some(method) = METHODS.iter().find(|it| **it == key) {
                if self.opens_map()? {
                    let mut servers = None;
                    while let Some((key, _)) = self.key()? {
                        if key == "servers" {
                            servers = Some(self.servers()?);
                        } else {
                            self.is_whole &= key != "<<";
                            self.skip()?;
                        }
                    }
                    item.operations.push(Found {
                        method,
                        place: (place.start.index(), place.end.index()),
                        servers,
                    });
                } else {
                    self.is_whole = false;
                }
            } else {
                self.is_whole &= !["$ref", "<<"].contains(&key.as_str());
                self.skip()?;
            }
        }
        Ok(item)
    }

    fn finish(self, text: &str) -> Specification {
        let mut is_whole = self.is_whole;
        let mut hosts = HashSet::new();
        let mut operations = Vec::new();
        let mut address_bytes = 0;
        let default = [Some("/".to_owned())];
        let places = self.items.iter().flat_map(|it| &it.operations);
        let mut spans = spans_of(text, places.map(|it| it.place)).into_iter();
        for item in &self.items {
            let path = Path::of_template(&item.template);
            for found in &item.operations {
                let servers = found
                    .servers
                    .as_ref()
                    .or(item.servers.as_ref())
                    .or(self.servers.as_ref());
                let servers = servers.map_or(&default[..], |it| it);
                let written = servers.iter().flatten().map(String::len).sum::<usize>();
                address_bytes += written + servers.len() * item.template.len();
                if address_bytes > MOST_ADDRESS_BYTES {
                    is_whole = false;
                    break;
                }
                let addresses: Vec<_> = servers
                    .iter()
                    .map(|server| {
                        let (host, prefix) = address_of(server.as_deref());
                        (host, prefix.then(&path))
                    })
                    .collect();
                hosts.extend(addresses.iter().filter_map(|(host, _)| host.clone()));
                let span = spans.next().flatten();
                let span = span.and_then(|span| unquoted(text, span, found.method));
                match span {
                    Some(span) => operations.push(Operation {
                        method: found.method.to_ascii_uppercase(),
                        template: item.template.clone(),
                        span,
                        addresses,
                    }),
                    // Its method is written in a way that has no place of its own, like an escape.
                    None => is_whole = false,
                }
            }
        }
        Specification {
            operations,
            hosts,
            is_whole,
        }
    }
}

/// The host and the path of a server's URL. A variable in the host leaves it without a name.
fn address_of(url: Option<&str>) -> (Option<String>, Path) {
    let Some(url) = url else {
        return (None, Path::unknown());
    };
    let rest = url
        .split_once("://")
        .map(|(_, rest)| rest)
        .or_else(|| url.strip_prefix("//"));
    match rest {
        Some(rest) => {
            let (host, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
            let is_written = !host.contains(['{', '}']);
            let path = Path::of_server(path.trim_end_matches('/'));
            (is_written.then(|| host.to_ascii_lowercase()), path)
        }
        None if url.is_empty() || url.starts_with('/') => {
            (None, Path::of_server(url.trim_end_matches('/')))
        }
        // It's relative to where the document is served.
        None => (None, Path::unknown()),
    }
}

/// The bytes of places that come in characters, in the order of the text.
fn spans_of(
    text: &str,
    places: impl Iterator<Item = (usize, usize)>,
) -> Vec<Option<(usize, usize)>> {
    if text.is_ascii() {
        return places.map(Some).collect();
    }
    let ends = text.char_indices().map(|(at, _)| at).chain([text.len()]);
    let mut ends = ends.enumerate().peekable();
    let mut byte_of = |character: usize| {
        while ends.next_if(|(at, _)| *at < character).is_some() {}
        ends.peek()
            .filter(|(at, _)| *at == character)
            .map(|(_, byte)| *byte)
    };
    places
        .map(|(start, end)| Some((byte_of(start)?, byte_of(end)?)))
        .collect()
}

/// The place of a key's own text, without its quotes, or nothing when that isn't what is there.
fn unquoted(text: &str, (start, end): (usize, usize), key: &str) -> Option<ByteSpan> {
    let written = text.get(start..end)?;
    let inside = written.trim_start_matches(['"', '\'']);
    if !inside.starts_with(key) {
        return None;
    }
    let start = start + written.len() - inside.len();
    Some(ByteSpan {
        start: u32::try_from(start).ok()?,
        end: u32::try_from(start + key.len()).ok()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> Specification {
        match Reading::of(text) {
            Reading::Read(specification) => specification,
            other => panic!("{other:?}: {text}"),
        }
    }

    /// Each operation by its name, with the text at its place.
    fn named<'t>(text: &'t str, specification: &Specification) -> Vec<(String, &'t str)> {
        let operations = specification.operations.iter();
        operations
            .map(|it| {
                let place = it.span.start as usize..it.span.end as usize;
                (format!("{} {}", it.method, it.template), &text[place])
            })
            .collect()
    }

    #[test]
    fn an_operation_is_at_its_method_however_the_text_is_written() {
        for text in [
            "openapi: 3.1.0\npaths:\n  /a:\n    post: {}\n",
            "openapi: '3.0.3'\n'paths':\n  \"/a\":\n    'post': {}\n",
            "{\"openapi\": \"3.1.0\", \"paths\": {\"/a\": {\"post\": {}}}}",
            "{\n\t\"openapi\" : \"3.1.0\",\n\t\"paths\": {\"/a\": {\"post\": {}}}\n}\n",
            "\u{feff}openapi: 3.1.0\r\npaths:\r\n  /a:\r\n    post: {}\r\n",
            // Two bytes, then four, before the operation.
            "openapi: 3.1.0\ninfo: {title: é 🚲}\npaths:\n  /a:\n    summary: ü\n    post: {}\n",
            "# post\nopenapi: 3.1.0\npaths:\n  /a: # post\n    post: {}\n",
        ] {
            let specification = read(text);
            let expected = [("POST /a".to_owned(), "post")];
            assert_eq!(named(text, &specification), expected, "{text:?}");
            assert!(specification.is_whole, "{text:?}");
        }
    }

    #[test]
    fn a_part_that_is_somewhere_else_is_not_read() {
        for rest in [
            "  /a:\n    $ref: ./a.yaml\n",
            "  /a: *item\n",
            "  /a:\n    post: *operation\n",
            "  /a:\n    <<: *item\n",
            "  $ref: ./paths.yaml\n",
            "  /a:\n    post:\n",
            "  /a:\n    \"\\x70ost\": {}\n",
        ] {
            let text = format!(
                "openapi: 3.1.0\nx: &item {{a: &operation {{}}}}\npaths:\n  /b:\n    get: {{}}\n{rest}"
            );
            let specification = read(&text);
            assert!(!specification.is_whole, "{rest}");
            let expected = [("GET /b".to_owned(), "get")];
            assert_eq!(named(&text, &specification), expected, "{rest}");
        }
    }

    #[test]
    fn says_what_a_text_is() {
        let nested = |depth| {
            format!(
                "openapi: 3.1.0\na: {}{}\n",
                "[".repeat(depth),
                "]".repeat(depth)
            )
        };
        // The map around the lists is the first level.
        let (deepest, deeper) = (nested(DEEPEST - 1), nested(DEEPEST));
        let deep = format!("openapi: 3.1.0\na: {}", "[".repeat(100_000));
        let long = format!("openapi: 3.1.0\na: [{}]\n", "0,".repeat(MOST_EVENTS));
        // Each name stands for ten of the one before it.
        let bomb: String = (1..30)
            .map(|at| {
                let names = vec![format!("*a{}", at - 1); 10].join(", ");
                format!("a{at}: &a{at} [{names}]\n")
            })
            .collect();
        let bomb = format!("openapi: 3.1.0\na0: &a0 [0]\n{bomb}");
        assert!(matches!(Reading::of(&bomb), Reading::Read(_)));
        for (text, kind) in [
            ("", "Other"),
            ("a: 1\n", "Other"),
            ("- openapi: 3.1.0\n", "Other"),
            ("a:\n  openapi: 3.1.0\n", "Other"),
            ("a: {\nopenapi: 3.1.0\n", "Broken"),
            ("openapi: 3.1.0\n", "Read"),
            ("openapi: 3.1.0\npaths: {\n", "NotValid"),
            ("openapi: 3.1.0\n---\nopenapi: 3.1.0\n", "NotValid"),
            ("{\"openapi\": \"3.1.0\", \"paths\": {\"/a\":", "NotValid"),
            (&deepest, "Read"),
            (&deeper, "NotValid"),
            (&deep, "NotValid"),
            (&long, "NotValid"),
            ("openapi: 2.0\n", "OtherVersion"),
            ("openapi: 4.0.0\n", "OtherVersion"),
            ("swagger: '2.0'\n", "OtherVersion"),
            ("swagger: '3.0'\n", "OtherVersion"),
            // Both, in either order.
            ("openapi: 3.1.0\nswagger: '2.0'\n", "OtherVersion"),
            ("swagger: '2.0'\nopenapi: 3.1.0\n", "OtherVersion"),
            ("openapi: {a: 1}\n", "Other"),
        ] {
            let found = format!("{:?}", Reading::of(text));
            assert!(
                found.starts_with(kind),
                "{}: {found}",
                &text[..text.len().min(60)]
            );
        }
    }

    #[test]
    fn a_path_goes_behind_its_servers() {
        let text = "openapi: 3.1.0
servers: [{url: 'https://API.example.com/v1/'}, {url: /v2}]
paths:
  /a:
    get: {}
    post: {servers: [{url: 'https://{region}.example.com'}]}
  /b:
    servers: [{url: 'http://localhost:80'}]
    get: {servers: []}
    put: {}
  /c:
    get: {servers: [{url: 'v3'}]}
";
        let specification = read(text);
        let addresses: Vec<_> = specification
            .operations
            .iter()
            .map(|it| (it.method.as_str(), it.addresses.clone()))
            .collect();
        let host = |host: &str| Some(host.to_owned());
        let path = Path::of_template;
        assert_eq!(
            addresses,
            [
                (
                    "GET",
                    vec![
                        (host("api.example.com"), path("/v1/a")),
                        (None, path("/v2/a"))
                    ]
                ),
                ("POST", vec![(None, path("/a"))]),
                ("GET", vec![(None, path("/b"))]),
                ("PUT", vec![(host("localhost:80"), path("/b"))]),
                ("GET", vec![(None, Path::unknown().then(&path("/c")))]),
            ]
        );
        let hosts = ["api.example.com", "localhost:80"].map(str::to_owned);
        assert_eq!(specification.hosts, HashSet::from(hosts));
    }

    #[test]
    fn more_servers_than_an_api_has_are_a_part_that_was_not_read() {
        let servers = "{url: /a},".repeat(MOST_SERVERS + 1);
        let text = format!("openapi: 3.1.0\nservers: [{servers}]\npaths: {{/a: {{get: {{}}}}}}\n");
        let specification = read(&text);
        assert!(!specification.is_whole);
        assert_eq!(specification.operations[0].addresses.len(), MOST_SERVERS);
    }

    #[test]
    fn longer_addresses_than_an_api_has_are_a_part_that_was_not_read() {
        let methods = METHODS.map(|it| format!("{it}: {{}}")).join(", ");
        let paths: String = (0..200)
            .map(|at| format!("  /{at}{}: {{{methods}}}\n", "/a".repeat(400)))
            .collect();
        let servers = "{url: /a},".repeat(MOST_SERVERS);
        let long = format!("{{url: 'https://{}.example.com'}}", "a".repeat(200_000));
        for (servers, paths) in [
            (servers.as_str(), paths.as_str()),
            (&long, &paths.replace("/a", "")),
        ] {
            let text = format!("openapi: 3.1.0\nservers: [{servers}]\npaths:\n{paths}");
            let specification = read(&text);
            assert!(!specification.is_whole);
            let count = specification.operations.len();
            assert!((1..200 * METHODS.len()).contains(&count), "{count}");
        }
    }
}
