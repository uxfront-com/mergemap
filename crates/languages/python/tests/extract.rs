//! What the adapter finds in one file, by the rules in `src/facts.rs`.

use mergemap_language_core::{
    AdapterError, ByteSpan, Call as WrittenCall, Capability, CapabilityName, Declaration,
    DeclarationKind, Extraction, FileFacts, LanguageAnalyzer, Piece, Reference, ReferenceKind,
    SourceFile, Value as Written,
};
use mergemap_language_python::Python;

use DeclarationKind::{Class, Function, Type, Value};
use ReferenceKind::{Call, Import};

/// A fact as a test writes it: its kind, its name and the text its span covers. Where that text is
/// too short to find, it's between `«` and `»`, with some of what is around it.
type Expected<'t, K> = (K, &'t str, &'t str);

fn extract(text: &str) -> Result<Extraction, AdapterError> {
    Python::default().extract(&SourceFile {
        kind: "python",
        text,
    })
}

/// The span of each fact. Each is looked for from the start of the one before it, which holds the
/// facts to their order too.
fn located<K: Copy>(source: &str, facts: &[Expected<'_, K>]) -> Vec<(K, String, ByteSpan)> {
    let mut from = 0;
    let locate = |(kind, name, text): &Expected<'_, K>| {
        let (before, rest) = text.split_once('«').unwrap_or(("", text));
        let (covered, after) = rest.split_once('»').unwrap_or((rest, ""));
        let found = source[from..].find(&format!("{before}{covered}{after}"));
        let found = found.unwrap_or_else(|| panic!("{text:?} isn't after the fact before it"));
        from += found + before.len();
        let span = ByteSpan {
            start: u32::try_from(from).unwrap(),
            end: u32::try_from(from + covered.len()).unwrap(),
        };
        (*kind, (*name).to_owned(), span)
    };
    facts.iter().map(locate).collect()
}

#[track_caller]
fn assert_declares(source: &str, expected: &[Expected<'_, DeclarationKind>]) {
    let extraction = extract(source).unwrap();
    let named = |it: &Declaration| (it.kind, it.name.to_string(), it.span);
    let found: Vec<_> = extraction.facts.declarations.iter().map(named).collect();
    assert_eq!(found, located(source, expected), "{source}");
}

#[track_caller]
fn assert_refers(source: &str, expected: &[Expected<'_, ReferenceKind>]) {
    let extraction = extract(source).unwrap();
    let named = |it: &Reference| (it.kind, it.name.to_string(), it.span);
    let found: Vec<_> = extraction.facts.references.iter().map(named).collect();
    assert_eq!(found, located(source, expected), "{source}");
}

/// The adapter leaves how far the links got to `resolve`.
fn syntax(extraction: &Extraction) -> &Capability {
    let [report] = &extraction.coverage[..] else {
        panic!("{:?}", extraction.coverage);
    };
    assert_eq!(report.capability, CapabilityName::Syntax);
    &report.status
}

#[test]
fn claims_py_and_pyi() {
    let descriptor = Python::default().descriptor();
    assert_eq!(descriptor.id.as_str(), "python");
    let claimed = |name: &str| {
        let extension = name.rsplit('.').next().unwrap();
        let mut kinds = descriptor.kinds.iter();
        kinds.any(|kind| {
            kind.filenames.iter().any(|it| it == name)
                || kind.extensions.iter().any(|it| it == extension)
        })
    };
    for name in ["a.py", "a.pyi", "pyproject.toml"] {
        assert!(claimed(name), "{name}");
    }
    for name in ["a.pyc", "a.ipynb", "Cargo.toml", "setup.cfg"] {
        assert!(!claimed(name), "{name}");
    }
    assert_eq!(syntax(&extract("x = 1\n").unwrap()), &Capability::Available);
}

#[test]
fn lists_every_declaration() {
    let source = r#"
@cache
def outer(parameter, other=1):
    local = 1
    local: int = 2
    def inner(): pass
    helper = lambda: local
    class Nested:
        field = 1
    type Hidden = int
    for step in []: pass
async def wait(): pass
short = lambda x: x
typed: F = lambda: 0
grouped = (lambda: 0)
@final
class Shape(Base, metaclass=Meta):
    count = 0
    size: int
    width, height = 1, 2
    type Kind = str
    def __init__(self):
        self.x = 1
    @property
    async def area(self): return 0
    class Inner:
        deep = 1
    if count:
        more = 2
class Generic[T]: pass
type Alias = int
type Pairs[T] = list[T]
one = two = 3
bare: int
first, (second, *rest), [last] = one
if one:
    inside = 1
one += 1
one.field = 1
one[0] = 1
type(one).field = 1
for loop in []: pass
with open(one) as file: pass
if (walrus := one): pass
try: pass
except Error as error: pass
"#;
    assert_declares(
        source,
        &[
            (
                Function,
                "outer",
                "def outer(parameter, other=1):\n    local = 1\n    local: int = 2\n    \
                 def inner(): pass\n    helper = lambda: local\n    class Nested:\n        \
                 field = 1\n    type Hidden = int\n    for step in []: pass",
            ),
            (Function, "inner", "def inner(): pass"),
            (Function, "helper", "helper = lambda: local"),
            (Class, "Nested", "class Nested:\n        field = 1"),
            (Value, "field", "field = 1"),
            (Function, "wait", "async def wait(): pass"),
            (Function, "short", "short = lambda x: x"),
            (Function, "typed", "typed: F = lambda: 0"),
            (Value, "grouped", "grouped = (lambda: 0)"),
            (
                Class,
                "Shape",
                &source
                    [source.find("class Shape").unwrap()..source.find("\nclass Generic").unwrap()],
            ),
            (Value, "count", "count = 0"),
            (Value, "size", "size: int"),
            (Value, "width", "width, height = 1, 2"),
            (Value, "height", "width, height = 1, 2"),
            (Type, "Kind", "type Kind = str"),
            (
                Function,
                "__init__",
                "def __init__(self):\n        self.x = 1",
            ),
            (Function, "area", "async def area(self): return 0"),
            (Class, "Inner", "class Inner:\n        deep = 1"),
            (Value, "deep", "deep = 1"),
            (Value, "more", "more = 2"),
            (Class, "Generic", "class Generic[T]: pass"),
            (Type, "Alias", "type Alias = int"),
            (Type, "Pairs", "type Pairs[T] = list[T]"),
            (Value, "one", "one = two = 3"),
            (Value, "two", "two = 3"),
            (Value, "bare", "bare: int"),
            (Value, "first", "first, (second, *rest), [last] = one"),
            (Value, "second", "first, (second, *rest), [last] = one"),
            (Value, "rest", "first, (second, *rest), [last] = one"),
            (Value, "last", "first, (second, *rest), [last] = one"),
            (Value, "inside", "inside = 1"),
        ],
    );
}

#[test]
fn lists_every_reference() {
    let source = r#"
from __future__ import annotations
import a.b
import a as b, c.d as e
from a import b, c as d
from a.b import (
    c,  # A comment.
    d,
)
from . import b
from ..a import b
from . . a import spaced
from a import *
from .. import *
if TYPE_CHECKING:
    from typed import T
def later():
    import inside
    plain()
@decorate(1)
@plain_decorator
class C(make_base()):
    def run(self):
        super().run()
one.two.three()
chained().next()
(grouped)(1)
items[0](1)
curried()()
[*spread(), *spread.more().last()]
type(one).field = 1
print("a")
await_me = lambda: (yield waited())
"#;
    assert_refers(
        source,
        &[
            (Import, "__future__.annotations", "annotations"),
            (Import, "a.b", "a.b"),
            (Import, "a", "a as b"),
            (Import, "c.d", "c.d as e"),
            (Import, "a.b", "from a import «b»"),
            (Import, "a.c", "c as d"),
            (Import, "a.b.c", "«c»,  #"),
            (Import, "a.b.d", "«d»,"),
            (Import, ".b", "from . import «b»"),
            (Import, "..a.b", "from ..a import «b»"),
            (Import, "..a.spaced", "spaced"),
            (Import, "a.*", "*"),
            (Import, "..*", "from .. import «*»"),
            (Import, "typed.T", "import «T»"),
            (Import, "inside", "inside"),
            (Call, "plain", "plain"),
            (Call, "decorate", "decorate"),
            (Call, "make_base", "make_base"),
            (Call, "super", "super"),
            (Call, "run", "run"),
            (Call, "three", "three"),
            (Call, "chained", "chained"),
            (Call, "next", "next"),
            (Call, "grouped", "grouped"),
            (Call, "curried", "curried"),
            (Call, "spread", "spread"),
            (Call, "more", "more"),
            (Call, "last", "last"),
            (Call, "type", "type"),
            (Call, "print", "print"),
            (Call, "waited", "waited"),
        ],
    );
}

#[test]
fn takes_a_loaded_module_for_an_import() {
    // The name an import gives the function counts wherever the import is.
    assert_refers(
        r#"
importlib.import_module("a.b")
il.import_module(r'c', package)
load("d")
__import__("e", globals())
[*load("f")]
import importlib.util
import importlib as il
def f():
    from importlib import import_module as load
"#,
        &[
            (Import, "a.b", "importlib.import_module(\"a.b\")"),
            (Import, "c", "il.import_module(r'c', package)"),
            (Import, "d", "load(\"d\")"),
            (Import, "e", "__import__(\"e\", globals())"),
            (Call, "globals", "globals"),
            (Import, "f", "load(\"f\")"),
            (Import, "importlib.util", "importlib.util"),
            (Import, "importlib", "importlib as il"),
            (Import, "importlib.import_module", "import_module as load"),
        ],
    );
    // Without that import, the same name is anyone's.
    assert_refers(
        "loader.import_module('a')\nimport_module('b')\n",
        &[
            (Call, "import_module", "import_module"),
            (Call, "import_module", "\n«import_module»"),
        ],
    );
    for argument in [
        "",
        "name",
        "'.a', 'b'",
        "''",
        "'a/b'",
        "'a..b'",
        "f'a'",
        "b'a'",
        "f'{a}'",
        "'a' 'b'",
        "'a\\x62'",
        "*names",
        "name='a'",
    ] {
        let source = format!("__import__({argument})\n");
        assert_refers(&source, &[(Call, "__import__", "__import__")]);
    }
}

#[test]
fn spans_cover_the_exact_bytes() {
    let source = "\u{feff}# é\r\nname = \"日本\"; other = '🎉'; import a.b\r\n\
                  def größe(x):\r\n    return f(\"é\", g(x))\r\n";
    assert_declares(
        source,
        &[
            (Value, "name", "name = \"日本\""),
            (Value, "other", "other = '🎉'"),
            (
                Function,
                "größe",
                "def größe(x):\r\n    return f(\"é\", g(x))",
            ),
        ],
    );
    assert_refers(
        source,
        &[
            (Import, "a.b", "a.b"),
            (Call, "f", "«f»(\"é\""),
            (Call, "g", "«g»(x)"),
        ],
    );
}

#[test]
fn keeps_the_facts_around_an_error() {
    let source = "before = 1\ndef f(:\n    pass\nimport after\n";
    let extraction = extract(source).unwrap();
    let declared = extraction.facts.declarations.iter();
    let declared: Vec<&str> = declared.map(|it| it.name.as_str()).collect();
    assert_eq!(declared, ["before", "f"]);
    assert_eq!(extraction.facts.references[0].name.as_str(), "after");
    let Capability::Partial(reason) = syntax(&extraction) else {
        panic!("{:?}", extraction.coverage);
    };
    assert_eq!(
        reason.as_str(),
        "The parser couldn't read part of this file."
    );
    let [diagnostic] = &extraction.diagnostics[..] else {
        panic!("{:?}", extraction.diagnostics);
    };
    let expected = "The parser couldn't read this part of the file.";
    assert_eq!(diagnostic.message.as_str(), expected);
    assert!(diagnostic.span.is_some());

    let several = extract("x = 1\n$\ny = 2\n?\nz = 3\n").unwrap();
    let message = several.diagnostics[0].message.as_str();
    assert!(message.ends_with("parts of this file. This is the first."));
}

#[test]
fn a_file_with_nothing_to_read_fails_and_an_empty_one_does_not() {
    let error = extract("((((\n").unwrap_err();
    assert_eq!(error.message, "The parser couldn't read it.");
    for source in ["", "# Only a comment.\n", "\u{feff}", "'''Only a text.'''"] {
        let extraction = extract(source).unwrap();
        assert!(extraction.facts.references.is_empty());
        assert_eq!(syntax(&extraction), &Capability::Available, "{source}");
    }
}

#[test]
fn finds_every_fact_of_a_deep_file() {
    const DEPTH: usize = 20_000;
    let source = format!("{}{}\n", "f(".repeat(DEPTH), ")".repeat(DEPTH));
    assert_eq!(extract(&source).unwrap().facts.references.len(), DEPTH);
    let source = format!("{}1\n", "a = ".repeat(DEPTH));
    assert_eq!(extract(&source).unwrap().facts.declarations.len(), DEPTH);
}

#[test]
fn a_settings_file_says_whether_it_is_toml() {
    for (text, expected) in [
        ("[project]\nname = 'a'\n", ""),
        ("[project\n", "It isn't valid TOML."),
    ] {
        let source = SourceFile {
            kind: "settings",
            text,
        };
        let extraction = Python::default().extract(&source).unwrap();
        let reasons = extraction
            .coverage
            .iter()
            .map(|report| match &report.status {
                Capability::Available => "",
                Capability::Partial(reason) | Capability::Unavailable(reason) => reason.as_str(),
            });
        let reasons: Vec<_> = reasons.collect();
        assert_eq!(reasons, [expected, "Links from TOML files aren't read."]);
    }
}

/// A call in short: what it's called on, its name and its arguments, then what else is said of it.
fn in_short(facts: &FileFacts, call: &WrittenCall) -> String {
    let receiver = call
        .receiver
        .as_ref()
        .map_or(String::new(), |it| format!("{}.", value(it)));
    let arguments: Vec<String> = call
        .arguments
        .iter()
        .map(|it| match &it.name {
            Some(name) => format!("{name}={}", value(&it.value)),
            None => value(&it.value),
        })
        .collect();
    let name = &*facts.references[call.reference].name;
    let bound_to = call.bound_to.as_ref().map(|it| format!(" to {it}"));
    [
        format!("{receiver}{name}({})", arguments.join(", ")),
        bound_to.unwrap_or_default(),
        (if call.is_whole { "" } else { " in part" }).to_owned(),
        (if call.decorates { " decorates" } else { "" }).to_owned(),
        (if call.is_bound { " bound" } else { "" }).to_owned(),
    ]
    .concat()
}

/// A value in short, with `…` for each part that isn't known.
fn value(it: &Written) -> String {
    match it {
        Written::Text(pieces) => {
            let pieces = pieces.iter().map(|piece| match piece {
                Piece::Written(text) => text.as_str(),
                Piece::Unknown => "…",
            });
            format!("'{}'", pieces.collect::<String>())
        }
        Written::List(values) => {
            format!(
                "[{}]",
                values.iter().map(value).collect::<Vec<_>>().join(", ")
            )
        }
        Written::Name(name) => name.clone(),
        Written::Called(name) => format!("{name}()"),
        Written::Fields { fields, is_whole } => {
            let fields = fields
                .iter()
                .map(|(key, it)| format!("{key}: {}", value(it)));
            let rest = (!is_whole).then(|| "…".to_owned());
            format!("{{{}}}", fields.chain(rest).collect::<Vec<_>>().join(", "))
        }
        Written::Unknown => "…".to_owned(),
    }
}

#[track_caller]
fn assert_calls(source: &str, expected: &[&str]) {
    let facts = extract(source).unwrap().facts;
    let calls = facts.calls.as_ref().unwrap();
    let found: Vec<String> = calls.iter().map(|call| in_short(&facts, call)).collect();
    assert_eq!(found, expected, "{source}");
}

#[test]
fn gives_what_is_written_in_each_call() {
    for (source, expected) in [
        ("f('/é/jobs')", "f('/é/jobs')"),
        (r"f(r'/a\d', '''b''')", r"f('/a\d', 'b')"),
        // What an escape stands for isn't read.
        (r"f('/a\n')", "f(…)"),
        ("f(f'/jobs/{id}/x')", "f('/jobs/…/x')"),
        ("f(f'/jobs/{{id}}')", "f(…)"),
        ("f('/jobs/{id}')", "f('/jobs/{id}')"),
        ("f(b'/a')", "f(…)"),
        ("f('/a' '/b')", "f(…)"),
        ("f('')", "f('')"),
        ("f(('/a'))", "f('/a')"),
        ("f(PATH, a.b)", "f(PATH, …)"),
        ("app = FastAPI(title='a')", "FastAPI(title='a') to app"),
        ("app: FastAPI = FastAPI()", "FastAPI() to app"),
        ("a, b = f()", "f()"),
        ("f(*a, '/b')", "f('/b') in part"),
        ("f('/b', **a)", "f('/b') in part"),
        (
            "f(['GET', [a]], ('b',), {'c'})",
            "f(['GET', …], ['b'], ['c'])",
        ),
        ("f({'a': 'b', c: 'd'})", "f({a: 'b', …})"),
        ("f({**a})", "f({…})"),
        ("self.app.get('/a')", "….get('/a')"),
        ("from a import f\nf()", "f() bound"),
        ("from a import b as f\nf()", "f() bound"),
    ] {
        assert_calls(source, &[expected]);
    }
    assert_calls("f(A(), b.c())", &["f(A(), c())", "A()", "b.c()"]);
}

#[test]
fn says_which_calls_decorate() {
    assert_calls(
        "@app.post('/a', tags=[f()])\n@g\ndef b(): h()\n",
        &["app.post('/a', tags=[f()]) decorates", "f()", "h()"],
    );
    // What it gives is called right away, which does the same.
    assert_calls(
        "app.post('/a')(b)\na(c())\na().b()\n",
        &[
            "app.post('/a') decorates",
            "a(c())",
            "c()",
            "a()",
            "a().b()",
        ],
    );
}
