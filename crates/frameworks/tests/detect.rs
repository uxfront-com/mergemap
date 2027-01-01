//! What the detector links and what it says, over files that the real adapters read.

use std::time::{Duration, Instant};

use mergemap_frameworks::{File, Found, Reading, Target, TooMany, can_be_specification, detect};
use mergemap_language_core::{
    Capability, CapabilityName, Extraction, Id, LanguageAnalyzer, SourceFile,
};
use mergemap_language_python::Python;
use mergemap_language_typescript::TypeScript;

/// A file of a test: its path and its text, or nothing for one whose text isn't there.
type Sent<'t> = (&'t str, Option<&'t str>);

struct ReadFile<'t> {
    id: Id,
    path: &'t str,
    text: Option<&'t str>,
    extraction: Option<Extraction>,
    reading: Option<Reading>,
}

fn read<'t>(&(path, text): &Sent<'t>) -> ReadFile<'t> {
    let analyze = |analyzer: &dyn LanguageAnalyzer, kind: &str| {
        let text = text?;
        analyzer.extract(&SourceFile { kind, text }).ok()
    };
    let extraction = match path.rsplit_once('.').unwrap().1 {
        "ts" => analyze(&TypeScript::default(), "ts"),
        "py" => analyze(&Python::default(), "py"),
        _ => None,
    };
    let text_of_specification = text.filter(|_| can_be_specification(path));
    ReadFile {
        id: Id::try_from(path).unwrap(),
        path,
        text,
        extraction,
        reading: text_of_specification.map(Reading::of),
    }
}

fn is_whole(extraction: &Extraction) -> bool {
    extraction
        .coverage
        .iter()
        .any(|it| it.capability == CapabilityName::Syntax && it.status == Capability::Available)
}

fn files<'a>(read: &'a [ReadFile<'_>]) -> Vec<File<'a>> {
    let file = |it: &'a ReadFile<'_>| File {
        id: &it.id,
        path: it.path,
        facts: it.extraction.as_ref().map(|it| &it.facts),
        is_whole: it.extraction.as_ref().is_some_and(is_whole),
        reading: it.reading.as_ref(),
    };
    read.iter().map(file).collect()
}

/// What was found on one side, to compare with what a test writes.
struct Seen {
    /// Each link, like `web.ts:fetch => app.py, by openapi.yaml:post app.py:post`. A guess has `~>`,
    /// and no handler `=/>`.
    links: Vec<String>,
    /// For each file with an answer, whether what it lacks is gone.
    complete: Vec<(String, bool)>,
    framework: Vec<(String, String)>,
}

impl Seen {
    fn of(read: &[ReadFile<'_>], found: &[Found]) -> Self {
        let written = |id: &Id, span: std::ops::Range<usize>| {
            let file = read.iter().find(|it| it.id == *id).unwrap();
            format!("{}:{}", file.path, &file.text.unwrap()[span])
        };
        let range =
            |span: &mergemap_language_core::ByteSpan| span.start as usize..span.end as usize;
        let mut seen = Self {
            links: Vec::new(),
            complete: Vec::new(),
            framework: Vec::new(),
        };
        for (file, found) in read.iter().zip(found) {
            let reason = match &found.framework {
                None => None,
                Some(Capability::Available) => Some(String::new()),
                Some(Capability::Partial(reason)) => Some(reason.to_string()),
                Some(Capability::Unavailable(reason)) => Some(format!("unavailable: {}", **reason)),
            };
            seen.framework
                .extend(reason.map(|it| (file.path.to_owned(), it)));
            let Some(links) = &found.links else { continue };
            seen.complete
                .push((file.path.to_owned(), links.is_complete));
            for link in &links.links {
                let facts = &file.extraction.as_ref().unwrap().facts;
                let call = written(&file.id, range(&facts.references[link.reference].span));
                let to = match &link.target {
                    Target::File(id) => format!("=> {}", id.as_str()),
                    Target::Candidate(id) => format!("~> {}", id.as_str()),
                    Target::Unanswered(name) => format!("=/> {}", name.as_str()),
                };
                let via: Vec<_> = link
                    .via
                    .iter()
                    .map(|(id, span)| written(id, range(span)))
                    .collect();
                seen.links
                    .push(format!("{call} {to}, by {}", via.join(" ")));
            }
        }
        seen
    }

    fn reason(&self, path: &str) -> &str {
        let found = self.framework.iter().find(|(it, _)| it == path);
        &found.unwrap_or_else(|| panic!("nothing of {path}")).1
    }
}

#[track_caller]
fn compare(old: &[Sent<'_>], new: &[Sent<'_>]) -> [Seen; 2] {
    let read = [old, new].map(|side| side.iter().map(read).collect::<Vec<_>>());
    let found = detect(&files(&read[0]), &files(&read[1])).unwrap();
    [0, 1].map(|at| Seen::of(&read[at], &found[at]))
}

/// What one side gives on its own.
#[track_caller]
fn look(side: &[Sent<'_>]) -> Seen {
    let [old, new] = compare(side, side);
    assert_eq!(old.links, new.links);
    assert!(new.complete.iter().all(|(_, is_complete)| *is_complete));
    new
}

const CLIENT: Sent<'_> = (
    "web.ts",
    Some(
        "export const cancel = (id: string) => fetch(`/jobs/${id}/cancel`, { method: 'POST' });\n",
    ),
);
const SPECIFICATION: Sent<'_> = (
    "openapi.yaml",
    Some("openapi: 3.1.0\npaths:\n  /jobs/{id}/cancel:\n    post:\n      operationId: cancelJob\n"),
);
const HANDLER: Sent<'_> = (
    "app.py",
    Some(
        "from fastapi import FastAPI\n\napp = FastAPI()\n\n@app.post('/jobs/{job_id}/cancel')\ndef cancel(job_id: str): ...\n",
    ),
);
const APP: &str = "from fastapi import FastAPI\n\napp = FastAPI()\n\n";
const HIDDEN: &str = "It may have HTTP calls or routes that aren't read.";
const PROVEN: &str = "web.ts:fetch => app.py, by openapi.yaml:post app.py:post";
const UNANSWERED: &str = "web.ts:fetch =/> POST /jobs/{id}/cancel, by openapi.yaml:post";
const GUESSED: &str = "web.ts:fetch ~> app.py, by openapi.yaml:post app.py:post";
const GUESSED_BY_PATH: &str = "web.ts:fetch ~> app.py, by app.py:post";

#[test]
fn an_operation_that_both_use_proves_a_link() {
    let seen = look(&[CLIENT, SPECIFICATION, HANDLER]);
    assert_eq!(seen.links, [PROVEN]);
    for file in ["web.ts", "openapi.yaml", "app.py"] {
        assert_eq!(seen.reason(file), "", "{file}");
    }
}

#[test]
fn a_path_alone_proves_nothing() {
    let seen = look(&[CLIENT, HANDLER]);
    assert_eq!(seen.links, [GUESSED_BY_PATH]);
    assert_eq!(seen.reason("web.ts"), "");
}

#[test]
fn every_part_of_the_proof_is_needed() {
    let handler = HANDLER.1.unwrap();
    let specification = SPECIFICATION.1.unwrap();
    let mounted = format!("{handler}\nmain = FastAPI()\nmain.mount('/v1', app)\n");
    let mounts_files = format!("{handler}\napp.mount('/static', StaticFiles(directory='a'))\n");
    let constant = handler.replace("'/jobs/{job_id}/cancel'", "PATH");
    let methods = handler.replace(
        "post('/jobs/{job_id}/cancel'",
        "api_route('/jobs/{job_id}/cancel', methods=METHODS",
    );
    let long = handler.replace("{job_id}/", "{rest:path}/");
    let slashed = handler.replace("cancel'", "cancel/'");
    let of_host = format!("{specification}servers:\n  - url: https://api.example.com\n");
    let under_prefix = format!("{specification}servers:\n  - url: /v1\n");
    let twice = format!("{specification}  /jobs/{{id}}/{{verb}}:\n    post: {{}}\n");
    let named_host = CLIENT
        .1
        .unwrap()
        .replace("`/jobs", "`https://api.example.com/jobs");
    let base_url = CLIENT.1.unwrap().replace("`/jobs", "`${API}/jobs");
    let asked = CLIENT.1.unwrap().replace("/cancel`", "/cancel?why=${why}`");
    let app = |text| [CLIENT, SPECIFICATION, ("app.py", Some(text))];
    let named = |text| [CLIENT, ("openapi.yaml", Some(text)), HANDLER];
    let from = |text| [("web.ts", Some(text)), SPECIFICATION, HANDLER];
    let guessed = [GUESSED];
    for (what, side, links) in [
        ("an app under a prefix", app(mounted.as_str()), &guessed[..]),
        ("an app of files", app(&mounts_files), &[PROVEN]),
        (
            "a path of the route that isn't written out",
            app(&constant),
            &[UNANSWERED],
        ),
        (
            "methods of the route that aren't written out",
            app(&methods),
            &[UNANSWERED],
        ),
        ("a parameter of any length", app(&long), &guessed),
        ("another end", app(&slashed), &guessed),
        ("a host in the specification", named(&of_host), &[PROVEN]),
        (
            "a prefix in the specification",
            named(&under_prefix),
            &[GUESSED_BY_PATH],
        ),
        // The written segment comes before the parameter.
        ("two operations that fit", named(&twice), &[PROVEN]),
        (
            "a start that isn't known",
            from(&base_url),
            &[GUESSED_BY_PATH],
        ),
        ("a query", from(&asked), &[PROVEN]),
        ("a host that no specification names", from(&named_host), &[]),
        (
            "a host that one names",
            [
                ("web.ts", Some(&named_host)),
                ("openapi.yaml", Some(&of_host)),
                HANDLER,
            ],
            &[PROVEN],
        ),
    ] {
        assert_eq!(look(&side).links, links, "{what}");
    }
}

#[test]
fn a_second_route_or_operation_leaves_a_guess() {
    let handler = HANDLER.1.unwrap();
    let constant = "from a import app\n\n@app.post(f'/jobs/{NAME}')\ndef other(): ...\n";
    for (what, other, links) in [
        (
            "the same route",
            ("b.py", Some(handler)),
            vec![
                GUESSED,
                "web.ts:fetch ~> b.py, by openapi.yaml:post b.py:post",
            ],
        ),
        (
            "one that may be it",
            ("b.py", Some(constant)),
            vec![GUESSED],
        ),
        (
            "the same operation",
            ("b.yaml", SPECIFICATION.1),
            vec![GUESSED_BY_PATH],
        ),
        (
            "one on a server whose address isn't known",
            (
                "b.yaml",
                Some(
                    "openapi: 3.1.0\nservers: [{url: '{base}'}]\npaths:\n  /cancel:\n    post: {}\n",
                ),
            ),
            vec![GUESSED],
        ),
        (
            "a Python file that isn't read whole",
            ("b.py", Some("def (:\n")),
            vec![GUESSED],
        ),
        (
            "a specification with no text",
            ("b/openapi.json", None),
            vec![GUESSED],
        ),
        (
            "one that isn't valid",
            ("b.yaml", Some("openapi: 3.1.0\npaths: {\n")),
            vec![GUESSED],
        ),
        (
            "one of another version",
            ("b.json", Some("{\"swagger\": \"2.0\"}")),
            vec![GUESSED],
        ),
        ("data with no text", ("b.json", None), vec![PROVEN]),
        ("other data", ("b.json", Some("{\"a\": 1}")), vec![PROVEN]),
    ] {
        let seen = look(&[CLIENT, SPECIFICATION, HANDLER, other]);
        assert_eq!(seen.links, links, "{what}");
    }
}

#[test]
fn a_router_has_a_whole_path_only_without_a_prefix() {
    let router = "from fastapi import APIRouter\n\nrouter = APIRouter(prefix='/jobs')\n\n@router.post('/{job_id}/cancel')\ndef cancel(job_id: str): ...\n";
    let link = |to: &str| format!("web.ts:fetch {to} jobs.py, by openapi.yaml:post jobs.py:post");
    for (main, to) in [
        ("app.include_router(router)", "=>"),
        ("app.include_router(router, prefix='/v1')", "~>"),
        ("app.include_router(router, **options)", "~>"),
        ("other.include_router(router)", "~>"),
        ("", "~>"),
    ] {
        let main = format!("from fastapi import FastAPI\n\napp = FastAPI()\n{main}\n");
        let seen = look(&[
            CLIENT,
            SPECIFICATION,
            ("jobs.py", Some(router)),
            ("main.py", Some(&main)),
        ]);
        assert_eq!(seen.links, [link(to)], "{main}");
    }
}

#[test]
fn a_call_or_a_route_with_no_link_says_why() {
    let handler = HANDLER.1.unwrap();
    let five_more = ["a.py", "b.py", "c.py", "d.py", "e.py"].map(|path| (path, HANDLER.1));
    let many = [&[CLIENT, HANDLER][..], &five_more].concat();
    let unwritten = format!(
        "{handler}\n@app.get(PATH)\ndef a(): ...\n\n@app.get(f'/b/{{PATH}}')\ndef b(): ...\n"
    );
    let gets = handler.replace("@app.post", "@app.get");
    for (what, side, client, handler) in [
        (
            "calls that aren't written out",
            &[
                ("web.ts", Some("fetch(url); fetch('/jobs', options);\n")),
                HANDLER,
            ][..],
            "2 HTTP calls are only known at run time.",
            "1 HTTP route has no caller that was found.",
        ),
        (
            "one that leads out of the repository",
            &[
                (
                    "web.ts",
                    Some("fetch('https://status.example.com/ping');\n"),
                ),
                HANDLER,
            ],
            "",
            "1 HTTP route has no caller that was found.",
        ),
        (
            "another method",
            &[CLIENT, SPECIFICATION, ("app.py", Some(&gets))],
            "1 HTTP call has no handler that was read.",
            "1 HTTP route has no caller that was found.",
        ),
        (
            "another path",
            &[
                ("web.ts", Some("fetch('/ping'); fetch('/pong');\n")),
                HANDLER,
            ],
            "2 HTTP calls match no route that was read.",
            "1 HTTP route has no caller that was found.",
        ),
        (
            "too many routes",
            &many,
            "1 HTTP call matches too many routes to list.",
            "1 HTTP route may have callers that aren't listed.",
        ),
        (
            "routes that aren't written out",
            &[CLIENT, ("app.py", Some(&unwritten))],
            "",
            "2 HTTP routes are only known at run time.",
        ),
        (
            "libraries",
            &[
                ("web.ts", Some("import axios from 'axios';\n")),
                ("app.py", Some("import django.urls\n")),
            ],
            "It uses an HTTP library that isn't read.",
            "It uses an HTTP library that isn't read.",
        ),
        (
            "a library that only calls",
            &[
                ("web.ts", Some("const a = 1;\n")),
                ("app.py", Some("def fetch(url): ...\nfetch('/a')\n")),
            ],
            "",
            "",
        ),
        (
            "a specification that isn't valid",
            &[
                CLIENT,
                ("openapi.yaml", Some("openapi: 3.1.0\npaths: {\n")),
                HANDLER,
            ],
            "An API specification couldn't be read, so its links are unknown.",
            "",
        ),
    ] {
        let seen = look(side);
        let said = [seen.reason("web.ts"), seen.reason("app.py")];
        assert_eq!(said, [client, handler], "{what}");
    }
}

#[test]
fn a_specification_that_cannot_be_read_says_so() {
    let broken = Some("<<<<<<< ours\nopenapi: 3.1.0\n: }");
    let reason = "unavailable: It isn't a valid API specification.";
    let seen = look(&[("openapi.yaml", broken), ("settings.yaml", broken)]);
    // Nothing says that the second one is a specification.
    let expected = [("openapi.yaml".to_owned(), reason.to_owned())];
    assert_eq!(seen.framework, expected);

    // Here the other side does.
    let [_, new] = compare(&[("api.yaml", SPECIFICATION.1)], &[("api.yaml", broken)]);
    assert_eq!(new.reason("api.yaml"), reason);
}

#[test]
fn a_fetch_of_the_files_own_is_not_read() {
    for text in [
        "import { fetch } from './client';\nfetch('/jobs/1/cancel', { method: 'POST' });\n",
        "function fetch(url: string) {}\nfetch('/jobs/1/cancel', { method: 'POST' });\n",
    ] {
        let seen = look(&[("web.ts", Some(text)), SPECIFICATION, HANDLER]);
        assert_eq!(seen.links, [""; 0], "{text}");
        assert_eq!(
            seen.reason("web.ts"),
            "It uses an HTTP library that isn't read."
        );
    }
    let text = "client.fetch('/jobs/1/cancel', { method: 'POST' });\n";
    let seen = look(&[("web.ts", Some(text)), SPECIFICATION, HANDLER]);
    assert_eq!(seen.links, [""; 0]);
    assert_eq!(seen.reason("web.ts"), HIDDEN);
    let text = "window.fetch('/jobs/1/cancel', { method: 'POST' });\n";
    let seen = look(&[("web.ts", Some(text)), SPECIFICATION, HANDLER]);
    assert_eq!(seen.links, [PROVEN]);
}

#[test]
fn a_route_can_be_called_on_its_function() {
    for route in [
        "app.post('/jobs/{job_id}/cancel')(cancel)",
        "app.route('/jobs/{job_id}/cancel', methods=['POST'])(cancel)",
    ] {
        let text = format!("{APP}{route}\n");
        let seen = look(&[CLIENT, SPECIFICATION, ("app.py", Some(&text))]);
        let link = PROVEN.replace(
            "app.py:post",
            if route.contains("route") {
                "app.py:route"
            } else {
                "app.py:post"
            },
        );
        assert_eq!(seen.links, [link], "{route}");
        assert_eq!(seen.reason("app.py"), "");
    }
}

#[test]
fn a_file_with_no_route_hides_none() {
    for text in [
        // The client of a test, or a call of something else.
        "client.post('/jobs')\n",
        "client = TestClient(app)\nclient.get('/jobs')\n",
        "@patch('a.b')\ndef test(): ...\n",
        "@cache(SIZE)\ndef read(): ...\n",
        "@app.exception_handler(404)\ndef lost(): ...\n",
    ] {
        let text = format!("{APP}{text}");
        let seen = look(&[("app.py", Some(&text))]);
        assert_eq!(seen.reason("app.py"), "", "{text}");
    }
}

#[test]
fn what_mounts_an_app_counts_under_any_name() {
    let guessed = [GUESSED];
    for (text, links) in [
        (
            "from starlette.routing import Mount as At\nAt('/v1', app=app)\n",
            &guessed,
        ),
        (
            "from fastapi.routing import Mount as At\nAt('/v1', app=app)\n",
            &guessed,
        ),
        (
            "from werkzeug.middleware.dispatcher import DispatcherMiddleware as Under\nUnder(a, {'/v1': app})\n",
            &guessed,
        ),
        // One for files, and another one for an app.
        (
            "from starlette.routing import Mount\nfrom starlette.routing import Mount as At\nMount('/s', StaticFiles())\nAt('/v1', app=app)\n",
            &guessed,
        ),
        // Its call says that it's only for files.
        (
            "from starlette.routing import Mount\nMount('/s', StaticFiles(directory='a'))\n",
            &[PROVEN],
        ),
        ("from disks import Mount as At\nAt('/v1')\n", &[PROVEN]),
        (
            "from starlette.routing import SomeMount as At\nAt('/v1')\n",
            &[PROVEN],
        ),
    ] {
        let seen = look(&[CLIENT, SPECIFICATION, HANDLER, ("main.py", Some(text))]);
        assert_eq!(seen.links, links, "{text}");
    }
}

/// Checks a change that leaves a link out, both ways round: the side without the link says that it
/// can't tell, and the one with it has nothing to say.
#[track_caller]
fn assert_left_out(with: &[Sent<'_>], without: &[Sent<'_>]) {
    for (old, new, at) in [(with, without, 1), (without, with, 0)] {
        let seen = compare(old, new);
        assert_eq!(seen[at].links, [""; 0]);
        assert_eq!(seen[at].complete, [("web.ts".to_owned(), false)]);
        assert!(!seen[1 - at].links.is_empty());
        assert_eq!(seen[1 - at].complete, [("web.ts".to_owned(), true)]);
    }
}

#[test]
fn left_out_as_too_many_routes_fit() {
    let of = |paths: &[&'static str]| -> Vec<Sent<'_>> {
        let handlers = paths.iter().map(|path| (*path, HANDLER.1));
        [CLIENT].into_iter().chain(handlers).collect()
    };
    let five = ["a.py", "b.py", "c.py", "d.py", "e.py"];
    assert_left_out(&of(&five), &of(&[&five[..], &["f.py"]].concat()));
}

#[test]
fn left_out_as_the_path_of_the_call_is_not_written() {
    let moved = "const path = '/jobs/1/cancel';\nfetch(path, { method: 'POST' });\n";
    assert_left_out(
        &[CLIENT, SPECIFICATION, HANDLER],
        &[("web.ts", Some(moved)), SPECIFICATION, HANDLER],
    );
}

/// A `Request` has a method of its own, which options that name none leave as it is.
#[test]
fn left_out_as_the_method_is_in_a_request() {
    let moved = "const request = new Request('/jobs/1/cancel', { method: 'POST' });\nfetch(request, { signal });\n";
    assert_left_out(
        &[CLIENT, SPECIFICATION, HANDLER],
        &[("web.ts", Some(moved)), SPECIFICATION, HANDLER],
    );
}

#[test]
fn left_out_as_the_client_uses_a_library() {
    let moved = "import axios from 'axios';\naxios.post('/jobs/1/cancel');\n";
    assert_left_out(
        &[CLIENT, SPECIFICATION, HANDLER],
        &[("web.ts", Some(moved)), SPECIFICATION, HANDLER],
    );
}

#[test]
fn left_out_as_the_client_calls_fetch_in_a_way_that_is_not_read() {
    for moved in [
        "self.fetch('/jobs/1/cancel', { method: 'POST' });\n",
        "export const load = (event) => event.fetch('/jobs/1/cancel', { method: 'POST' });\n",
        "export const load = ({ fetch: send }) => send('/jobs/1/cancel', { method: 'POST' });\n",
        "const send = fetch;\nsend('/jobs/1/cancel', { method: 'POST' });\n",
        "const send = window.fetch.bind(window);\nsend('/jobs/1/cancel', { method: 'POST' });\n",
        "window['fetch']('/jobs/1/cancel', { method: 'POST' });\n",
        "fetch.call(window, '/jobs/1/cancel', { method: 'POST' });\n",
    ] {
        let without = [("web.ts", Some(moved)), SPECIFICATION, HANDLER];
        assert_left_out(&[CLIENT, SPECIFICATION, HANDLER], &without);
        assert_eq!(look(&without).reason("web.ts"), HIDDEN, "{moved}");
    }
}

#[test]
fn a_fetch_that_may_be_another_one_proves_nothing() {
    for (text, links) in [
        (
            "export const load = (fetch) => fetch('/jobs/1/cancel', { method: 'POST' });\n",
            [GUESSED],
        ),
        (
            "export const load = ({ fetch }) => fetch('/jobs/1/cancel', { method: 'POST' });\n",
            [GUESSED],
        ),
        // A method of that name is no name that a plain call can reach.
        (
            "export default { fetch() { return fetch('/jobs/1/cancel', { method: 'POST' }); } };\n",
            [PROVEN],
        ),
    ] {
        let seen = look(&[("web.ts", Some(text)), SPECIFICATION, HANDLER]);
        assert_eq!(seen.links, links, "{text}");
    }
}

#[test]
fn left_out_as_the_path_of_the_route_is_not_written() {
    let moved = HANDLER
        .1
        .unwrap()
        .replace("'/jobs/{job_id}/cancel'", "PATH");
    assert_left_out(&[CLIENT, HANDLER], &[CLIENT, ("app.py", Some(&moved))]);
}

#[test]
fn left_out_as_no_specification_names_the_host() {
    let client = "fetch('https://api.example.com/jobs/1/cancel', { method: 'POST' });\n";
    let of_host = format!(
        "{}servers:\n  - url: https://api.example.com\n",
        SPECIFICATION.1.unwrap()
    );
    let client = ("web.ts", Some(client));
    assert_left_out(
        &[client, ("openapi.yaml", Some(&of_host)), HANDLER],
        &[client, SPECIFICATION, HANDLER],
    );
}

#[test]
fn left_out_as_something_could_not_be_read() {
    let with = [CLIENT, SPECIFICATION, HANDLER];
    for (path, text) in [
        ("openapi.yaml", None),
        ("openapi.yaml", Some("openapi: 3.1.0\npaths: {\n")),
        ("openapi.yaml", Some("info: {\nopenapi: 3.1.0\n")),
        ("openapi.yaml", Some("openapi: 4.0.0\n")),
        (
            "openapi.yaml",
            Some("openapi: 3.1.0\npaths:\n  /jobs/{id}/cancel:\n    $ref: ./cancel.yaml\n"),
        ),
        ("web.ts", None),
    ] {
        let without: Vec<_> = with
            .iter()
            .map(|it| if it.0 == path { (path, text) } else { *it })
            .collect();
        assert_left_out(&with, &without);
    }
}

#[test]
fn left_out_as_the_handler_says_less_than_before() {
    let with = [CLIENT, SPECIFICATION, HANDLER];
    let moved = HANDLER
        .1
        .unwrap()
        .replace("'/jobs/{job_id}/cancel'", "PATH");
    let added = "from a import app, cancel\n\napp.add_api_route('/jobs/{job_id}/cancel', cancel)\n";
    let hidden = [
        "app.add_route('/jobs/{job_id}/cancel', cancel, methods=['POST'])\n",
        "register = app.post('/jobs/{job_id}/cancel')\nregister(cancel)\n",
        "post = app.post\n\n@post('/jobs/{job_id}/cancel')\ndef cancel(job_id: str): ...\n",
        "post = app.post\npost(PATH)(cancel)\n",
        "post = app.post\npost(path='/jobs/{job_id}/cancel')(cancel)\n",
    ]
    .map(|it| format!("{APP}{it}"));
    let texts = [None, Some("def (:\n"), Some(&moved), Some(added)];
    for text in texts.into_iter().chain(hidden.iter().map(|it| Some(&**it))) {
        let without = [CLIENT, SPECIFICATION, ("app.py", text)];
        for (old, new, at) in [(&with, &without, 1), (&without, &with, 0)] {
            let seen = compare(old, new);
            assert_eq!(seen[at].links, [UNANSWERED]);
            assert_eq!(seen[1 - at].links, [PROVEN]);
            // The handler may still be there, and may have been the answer all along.
            for side in seen {
                assert_eq!(side.complete, [("web.ts".to_owned(), false)]);
            }
        }
    }
    for text in &hidden[1..] {
        let seen = look(&[("app.py", Some(text))]);
        assert_eq!(seen.reason("app.py"), HIDDEN, "{text}");
    }
}

#[test]
fn a_link_that_nothing_can_still_make_is_gone() {
    let client = CLIENT.1.unwrap();
    let outside = "fetch('https://status.example.com/ping');\n";
    let both = format!("{client}{outside}");
    let renamed = HANDLER.1.unwrap().replace("/cancel'", "/stop'");
    let other = HANDLER.1.unwrap().replace("@app.post", "@app.get");
    let with = [("web.ts", Some(both.as_str())), HANDLER];
    for (what, without) in [
        ("the call", vec![("web.ts", Some(outside)), HANDLER]),
        (
            "the path of the route",
            vec![with[0], ("app.py", Some(&renamed))],
        ),
        (
            "the method of the route",
            vec![with[0], ("app.py", Some(&other))],
        ),
        ("the handler", vec![with[0]]),
    ] {
        for (old, new, at) in [(&with[..], &without[..], 1), (&without, &with, 0)] {
            let seen = compare(old, new);
            assert_eq!(seen[at].links, [""; 0], "{what}");
            assert_eq!(seen[at].complete, [("web.ts".to_owned(), true)], "{what}");
        }
    }
    // A file that isn't there says nothing.
    let [_, new] = compare(&with, &[HANDLER]);
    assert_eq!(new.complete, []);
}

#[test]
fn a_link_with_no_handler_is_gone_with_its_operation_or_its_call() {
    let with = [CLIENT, SPECIFICATION];
    let unknown = [("web.ts", Some("fetch(url, options);\n")), SPECIFICATION];
    let other = "openapi: 3.1.0\npaths:\n  /jobs:\n    get: {}\n";
    for (what, without, is_gone) in [
        (
            "the call is gone",
            vec![("web.ts", Some("")), SPECIFICATION],
            true,
        ),
        (
            "the operation is gone",
            vec![CLIENT, ("openapi.yaml", Some(other))],
            true,
        ),
        ("the specification is gone", vec![CLIENT], true),
        (
            "a handler is there",
            vec![CLIENT, SPECIFICATION, HANDLER],
            true,
        ),
        ("the call isn't written out", unknown.to_vec(), false),
        (
            "the specification can't be read",
            vec![CLIENT, ("openapi.yaml", None)],
            false,
        ),
    ] {
        let [old, new] = compare(&with, &without);
        assert_eq!(old.links, [UNANSWERED]);
        assert_eq!(new.complete, [("web.ts".to_owned(), is_gone)], "{what}");
    }
}

/// A specification that names the operation, and has another path where it can't be read.
const IN_PART: &str = "openapi: 3.1.0\npaths:\n  /jobs/{id}/cancel:\n    post: {}\n  /other:\n    $ref: ./other.yaml\n";

#[test]
fn a_link_with_no_handler_is_not_gone_when_its_operation_may_be_there() {
    let library = "import axios from 'axios';\naxios.post('/jobs/1/cancel');\n";
    for (what, with, without) in [
        (
            "no specification can be read",
            [CLIENT, ("openapi.yaml", Some(IN_PART))],
            [CLIENT, ("openapi.yaml", None)],
        ),
        (
            "the client uses a library",
            [CLIENT, SPECIFICATION],
            [("web.ts", Some(library)), SPECIFICATION],
        ),
    ] {
        let [old, new] = compare(&with, &without);
        assert_eq!(old.links, [UNANSWERED], "{what}");
        assert_eq!(new.links, [""; 0], "{what}");
        assert_eq!(new.complete, [("web.ts".to_owned(), false)], "{what}");
    }
}

/// The other side's specification can say what a call means, and isn't there to open.
#[test]
fn a_guess_never_goes_through_a_specification_of_the_other_side() {
    let mounted = ("main.py", Some("main.mount('/v1', app)\n"));
    let [old, new] = compare(
        &[CLIENT, SPECIFICATION, HANDLER, mounted],
        &[CLIENT, ("openapi.yaml", None), HANDLER, mounted],
    );
    assert_eq!(old.links, [GUESSED]);
    assert_eq!(new.links, [GUESSED_BY_PATH]);
}

/// A call can match one of many operations of one name, each on a host of its own. Looking through the
/// other side again for each of them took minutes.
#[test]
fn many_operations_of_one_name_are_looked_for_once() {
    const COUNT: usize = 30_000;
    let on_hosts: String = (0..COUNT)
        .map(|at| {
            format!("  /same:\n    get: {{servers: [{{url: 'https://h{at}.example.com'}}]}}\n")
        })
        .collect();
    let others: String = (0..2 * COUNT)
        .map(|at| format!("  /other{at}:\n    get: {{}}\n"))
        .collect();
    let [on_hosts, others] = [on_hosts, others].map(|it| format!("openapi: 3.1.0\npaths:\n{it}"));
    let client = ("web.ts", Some("fetch('https://h7.example.com/same');\n"));
    let started = Instant::now();
    let [old, new] = compare(
        &[client, ("openapi.yaml", Some(&on_hosts))],
        &[client, ("openapi.yaml", Some(&others))],
    );
    assert_eq!(
        old.links,
        ["web.ts:fetch =/> GET /same, by openapi.yaml:get"]
    );
    assert_eq!(new.complete, [("web.ts".to_owned(), true)]);
    assert!(started.elapsed() < Duration::from_secs(10));
}

#[test]
fn more_than_can_be_compared_is_an_error() {
    let client = "fetch('/a/b/c/d/e/f/g/h');\n".repeat(20_000);
    let handler = format!(
        "app = FastAPI()\n{}",
        "@app.get('/a/b/c/d/e/f/g/i')\ndef a(): ...\n".repeat(20_000)
    );
    let read = [
        ("web.ts", Some(client.as_str())),
        ("app.py", Some(&handler)),
    ]
    .map(|it| read(&it));
    assert_eq!(detect(&[], &files(&read)).unwrap_err(), TooMany);
}
