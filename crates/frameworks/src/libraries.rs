//! The HTTP libraries that aren't read. A file that uses one can make calls or add routes that
//! nothing here sees.

use mergemap_language_core::{FileFacts, ReferenceKind};

/// What a library does that isn't read.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Unread {
    pub makes_calls: bool,
    pub adds_routes: bool,
}

const CALLS: Unread = Unread {
    makes_calls: true,
    adds_routes: false,
};
const ROUTES: Unread = Unread {
    makes_calls: false,
    adds_routes: true,
};
const BOTH: Unread = Unread {
    makes_calls: true,
    adds_routes: true,
};

/// The modules, each with what is inside it.
const MODULES: [(&str, Unread); 14] = [
    ("aiohttp", BOTH),
    ("axios", CALLS),
    ("django", ROUTES),
    ("express", ROUTES),
    ("fastify", ROUTES),
    ("got", CALLS),
    ("hono", BOTH),
    ("httpx", CALLS),
    ("ky", CALLS),
    ("ofetch", CALLS),
    ("requests", CALLS),
    // FastAPI's own files import its responses and requests, which add no route.
    ("starlette.applications", ROUTES),
    ("starlette.routing", ROUTES),
    ("superagent", CALLS),
];

/// The names that a file calls with no import, or on an app it has.
const CALLED: [(&str, Unread); 6] = [
    ("$fetch", CALLS),
    ("XMLHttpRequest", CALLS),
    ("add_api_route", ROUTES),
    ("add_url_rule", ROUTES),
    ("ofetch", CALLS),
    ("useFetch", CALLS),
];

pub fn of(facts: &FileFacts) -> Unread {
    let mut found = Unread::default();
    for reference in &facts.references {
        let name = reference.name.as_str();
        let used = match reference.kind {
            ReferenceKind::Import => MODULES.iter().find(|(module, _)| is_in(name, module)),
            ReferenceKind::Call => CALLED.iter().find(|(called, _)| name == *called),
        };
        if let Some((_, it)) = used {
            found.makes_calls |= it.makes_calls;
            found.adds_routes |= it.adds_routes;
        }
    }
    found
}

/// Whether an import names a module or something in it, like `axios/retry` or `django.urls`.
fn is_in(name: &str, module: &str) -> bool {
    name.strip_prefix(module)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(['.', '/']))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_module_is_known_by_its_whole_name() {
        assert!(is_in("django.urls.path", "django"));
        assert!(is_in("axios", "axios"));
        assert!(is_in("hono/client", "hono"));
        for name in ["axios-mock", "./axios", ".requests.get", "kysely"] {
            assert!(
                !MODULES.iter().any(|(module, _)| is_in(name, module)),
                "{name}"
            );
        }
    }
}
