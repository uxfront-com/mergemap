//! What is a route of a Python service, and how much of its path is known.

use std::collections::HashMap;

use mergemap_language_core::{Argument, Call, FileFacts, Piece, ReferenceKind, Value};

use crate::{clients::with_gaps, libraries, paths::Path};

/// The files that can hold a route or mount an app.
const EXTENSIONS: [&str; 2] = ["py", "pyi"];

/// What makes something to put routes on, with the argument that gives it a prefix.
const MAKERS: [(&str, Option<&str>); 4] = [
    ("FastAPI", None),
    ("Flask", None),
    ("APIRouter", Some("prefix")),
    ("Blueprint", Some("url_prefix")),
];

/// The decorators that name their method, which is their own name in upper case.
const METHODS: [&str; 7] = ["get", "post", "put", "patch", "delete", "head", "options"];
/// The ones that take a list of methods.
const WITH_METHODS: [&str; 2] = ["route", "api_route"];
const DEFAULT_METHOD: &str = "GET";

/// What puts one app inside of another, whatever it's called on.
const MOUNTS: [&str; 3] = ["mount", "Mount", "DispatcherMiddleware"];
/// Where the ones that a file imports come from.
const MOUNTING: [&str; 3] = ["fastapi.", "starlette.", "werkzeug."];
/// An app of files has no route.
const FILES: &str = "StaticFiles";

/// What puts a router or a blueprint on an app, with the argument that adds a prefix.
const INCLUDES: [(&str, &str); 2] = [
    ("include_router", "prefix"),
    ("register_blueprint", "url_prefix"),
];

/// The routes of one file, and what it does to the routes of every file on its side.
#[derive(Debug, Default)]
pub struct Handler {
    pub routes: Vec<Route>,
    /// Whether it also adds routes with a library that isn't read.
    pub uses_library: bool,
    /// Whether it may add others that nothing here sees, like `post('/jobs')` after `post = app.post`.
    pub may_hide: bool,
    mounts_app: bool,
    /// For each router it puts on an app, whether that adds nothing to the router's own path.
    includes: Vec<bool>,
}

#[derive(Debug)]
pub struct Route {
    /// Its position in the references of the file.
    pub reference: usize,
    /// In upper case, or nothing when they aren't written out.
    pub methods: Option<Vec<String>>,
    /// What the file itself says of it.
    pub path: Path,
    /// Whether its path and its methods are written out.
    pub is_written: bool,
    /// Whether it's a route for certain. Another decorator can look like one whose path isn't
    /// written out.
    pub is_certain: bool,
    on: Owner,
}

/// What a route is on.
#[derive(Clone, Debug, Eq, PartialEq)]
enum Owner {
    App,
    /// A router or a blueprint, with the prefix of its own.
    Router(Path),
    /// Something that another file makes, or that this one makes in two ways.
    Unknown,
}

impl Handler {
    pub fn of(path: &str, facts: &FileFacts) -> Self {
        let mut found = Self {
            uses_library: libraries::of(facts).adds_routes,
            mounts_app: imports_a_mount(facts),
            ..Self::default()
        };
        if !can_hold_routes(path) {
            return found;
        }
        let named = |call: &Call| facts.references[call.reference].name.as_str();
        let calls = facts.calls.as_deref().unwrap_or_default();
        let owners = owners_in(calls, named);
        let owner_of = |receiver: &Option<Value>| match receiver {
            Some(Value::Name(name)) => owners.get(name.as_str()).cloned(),
            _ => None,
        };
        for call in calls {
            let name = named(call);
            if MOUNTS.contains(&name) {
                found.mounts_app |= !mounts_files(call);
            } else if let Some((_, prefix)) = INCLUDES.iter().find(|(it, _)| *it == name) {
                let is_on_app = owner_of(&call.receiver) == Some(Owner::App);
                let adds_prefix = argument(call, prefix).is_some() || !call.is_whole;
                found.includes.push(is_on_app && !adds_prefix);
            } else if call.decorates && call.receiver.is_some() {
                let owner = owner_of(&call.receiver);
                found.routes.extend(Route::of(call, name, owner));
            } else if call.decorates {
                // `post` can be the method of an app, and `patch` also replaces what a test names.
                found.may_hide |= match address_of(call) {
                    Some(Value::Text(pieces)) => starts_as_path(pieces),
                    address => address.is_some() && names_methods(name),
                };
            } else if names_methods(name) {
                found.may_hide |= owner_of(&call.receiver).is_some_and(|it| it != Owner::Unknown);
            }
        }
        found
    }

    /// Whether it may add a route that isn't in `routes`.
    pub fn has_others(&self) -> bool {
        self.uses_library || self.may_hide
    }
}

fn names_methods(name: &str) -> bool {
    METHODS.contains(&name) || WITH_METHODS.contains(&name)
}

/// Whether a file imports what mounts an app, and calls nothing by that name. It has another one then,
/// and what it's called with isn't known.
fn imports_a_mount(facts: &FileFacts) -> bool {
    let of_kind = |kind| {
        let references = facts.references.iter();
        references.filter(move |it| it.kind == kind)
    };
    MOUNTS.iter().any(|mount| {
        let imports = of_kind(ReferenceKind::Import).filter(|it| {
            let module = it.name.strip_suffix(mount);
            module.is_some_and(|it| {
                it.ends_with('.') && MOUNTING.iter().any(|from| it.starts_with(from))
            })
        });
        // A second import can be there for the other name alone.
        match imports.count() {
            0 => false,
            1 => !of_kind(ReferenceKind::Call).any(|it| it.name.as_str() == *mount),
            _ => true,
        }
    })
}

/// Whether a file of this path can hold a route.
pub fn can_hold_routes(path: &str) -> bool {
    let extension = path.rsplit_once('.').map(|(_, extension)| extension);
    extension.is_some_and(|it| {
        EXTENSIONS
            .iter()
            .any(|known| it.eq_ignore_ascii_case(known))
    })
}

/// What each name of a file is, for the ones that hold routes.
fn owners_in<'f>(
    calls: &'f [Call],
    named: impl Fn(&'f Call) -> &'f str,
) -> HashMap<&'f str, Owner> {
    let mut owners: HashMap<&str, Owner> = HashMap::new();
    for call in calls {
        let Some(name) = &call.bound_to else { continue };
        let maker = MAKERS.iter().find(|(maker, _)| *maker == named(call));
        let owner = maker.map_or(Owner::Unknown, |(_, prefix)| match prefix {
            None => Owner::App,
            Some(prefix) => Owner::Router(prefix_of(call, prefix)),
        });
        owners
            .entry(name)
            .and_modify(|known| {
                if *known != owner {
                    *known = Owner::Unknown;
                }
            })
            .or_insert(owner);
    }
    owners
}

/// The prefix that an argument gives, where none is an empty path.
fn prefix_of(call: &Call, name: &str) -> Path {
    match argument(call, name) {
        _ if !call.is_whole => Path::unknown(),
        None => Path::of_template(""),
        Some(Value::Text(pieces)) => template_of(pieces).0,
        Some(_) => Path::unknown(),
    }
}

fn argument<'c>(call: &'c Call, name: &str) -> Option<&'c Value> {
    let mut arguments = call.arguments.iter();
    let found = arguments.find(|it| it.name.as_deref() == Some(name));
    found.map(|it| &it.value)
}

fn mounts_files(call: &Call) -> bool {
    let is_files = |it: &Argument| matches!(&it.value, Value::Called(name) if name == FILES);
    call.is_whole && call.arguments.iter().any(is_files)
}

/// A route's path as it's written, and whether all of it is.
fn template_of(pieces: &[Piece]) -> (Path, bool) {
    let is_written = !pieces.contains(&Piece::Unknown);
    match with_gaps(pieces) {
        Some(text) => (Path::of_template(&text), is_written),
        None => (Path::unknown(), false),
    }
}

impl Route {
    fn of(call: &Call, name: &str, owner: Option<Owner>) -> Option<Self> {
        let methods = if METHODS.contains(&name) {
            Some(vec![name.to_ascii_uppercase()])
        } else if WITH_METHODS.contains(&name) {
            methods_of(call)
        } else {
            return None;
        };
        let address = address_of(call);
        let (path, is_path_written) = match address {
            Some(Value::Text(pieces)) => template_of(pieces),
            _ => (Path::unknown(), false),
        };
        let starts_as_path = matches!(address, Some(Value::Text(pieces)) if starts_as_path(pieces));
        let on = owner.unwrap_or(Owner::Unknown);
        // An empty path is one of a router's, which then has a prefix.
        let is_other_text = is_path_written && !starts_as_path && path != Path::of_template("");
        if on == Owner::Unknown && is_other_text {
            return None;
        }
        Some(Self {
            reference: call.reference,
            is_written: is_path_written && methods.is_some(),
            is_certain: on != Owner::Unknown || starts_as_path,
            methods,
            path,
            on,
        })
    }

    /// Whether it answers a method, or may when its own aren't written out.
    pub fn may_answer(&self, method: &str) -> bool {
        self.methods
            .as_ref()
            .is_none_or(|methods| methods.iter().any(|it| it == method))
    }
}

/// What a call gives as the path of a route.
fn address_of(call: &Call) -> Option<&Value> {
    let first = call.arguments.first().filter(|it| it.name.is_none());
    first
        .map(|it| &it.value)
        .or_else(|| argument(call, "path"))
        .or_else(|| argument(call, "rule"))
}

fn starts_as_path(pieces: &[Piece]) -> bool {
    matches!(pieces.first(), Some(Piece::Written(text)) if text.starts_with('/'))
}

/// The methods a route lists, or nothing when one isn't written out.
fn methods_of(call: &Call) -> Option<Vec<String>> {
    let values = match argument(call, "methods") {
        _ if !call.is_whole => return None,
        None => return Some(vec![DEFAULT_METHOD.to_owned()]),
        Some(Value::List(values)) => values,
        Some(_) => return None,
    };
    let methods = values.iter().map(|value| match value {
        Value::Text(pieces) => match &pieces[..] {
            [Piece::Written(method)] => Some(method.to_ascii_uppercase()),
            _ => None,
        },
        _ => None,
    });
    methods.collect()
}

/// How the apps and routers of one side are put together, as far as its files say.
#[derive(Clone, Copy, Debug)]
pub struct Mounts {
    /// Whether nothing may put an app under a prefix.
    apps_are_whole: bool,
    /// The same for a router or a blueprint.
    routers_are_whole: bool,
}

impl Mounts {
    /// `has_unread` says whether a file that can mount an app wasn't read whole.
    pub fn of<'h>(handlers: impl Iterator<Item = &'h Handler> + Clone, has_unread: bool) -> Self {
        let apps_are_whole = !has_unread && !handlers.clone().any(|it| it.mounts_app);
        let mut includes = handlers.flat_map(|it| &it.includes).peekable();
        Self {
            apps_are_whole,
            routers_are_whole: apps_are_whole
                && includes.peek().is_some()
                && includes.all(|it| *it),
        }
    }

    /// A route's path, with a start that isn't known where something may be in front of it.
    pub fn path_of(self, route: &Route) -> Path {
        let (prefix, is_whole) = match &route.on {
            Owner::App => (Path::of_template(""), self.apps_are_whole),
            Owner::Router(prefix) => (prefix.clone(), self.routers_are_whole),
            Owner::Unknown => (Path::of_template(""), false),
        };
        let path = prefix.then(&route.path);
        if is_whole {
            path
        } else {
            Path::unknown().then(&path)
        }
    }
}
