//! What the adapter finds in one file, by the rules in `src/facts.rs`.

use mergemap_language_core::{
    AdapterError, ByteSpan, Call as WrittenCall, Capability, CapabilityName, Declaration,
    DeclarationKind, Extraction, FileFacts, LanguageAnalyzer, Piece, Reference, ReferenceKind,
    SourceFile, Text, Value as Written,
};
use mergemap_language_typescript::TypeScript;

use DeclarationKind::{Class, Function, Module, Type, Value};
use ReferenceKind::{Call, Import};

/// A fact as a test writes it: its kind, its name and the text its span covers. Where that text is
/// too short to find, it's between `«` and `»`, with some of what is around it.
type Expected<'t, K> = (K, &'t str, &'t str);

fn extract(kind: &str, text: &str) -> Result<Extraction, AdapterError> {
    TypeScript::default().extract(&SourceFile { kind, text })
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
fn assert_declares(kind: &str, source: &str, expected: &[Expected<'_, DeclarationKind>]) {
    let extraction = extract(kind, source).unwrap();
    let named = |it: &Declaration| (it.kind, it.name.to_string(), it.span);
    let found: Vec<_> = extraction.facts.declarations.iter().map(named).collect();
    let expected = located(source, expected);
    assert_eq!(found, expected, "{source}");
}

#[track_caller]
fn assert_refers(kind: &str, source: &str, expected: &[Expected<'_, ReferenceKind>]) {
    let extraction = extract(kind, source).unwrap();
    let named = |it: &Reference| (it.kind, it.name.to_string(), it.span);
    let found: Vec<_> = extraction.facts.references.iter().map(named).collect();
    let expected = located(source, expected);
    assert_eq!(found, expected, "{kind}: {source}");
}

fn status(extraction: &Extraction, capability: CapabilityName) -> &Capability {
    let mut reports = extraction.coverage.iter();
    &reports
        .find(|report| report.capability == capability)
        .unwrap()
        .status
}

fn syntax(extraction: &Extraction) -> &Capability {
    status(extraction, CapabilityName::Syntax)
}

fn text(value: &str) -> Text {
    Text::try_from(value).unwrap()
}

#[test]
fn declares_everything_typescript_does() {
    let source = r#"
export function outer(parameter: string): void {
  const local = 1;
  let { taken } = parameter;
  function inner() {}
  const helper = () => local;
  class Nested { field = 1; }
  interface Hidden {}
  type Unseen = string;
  enum Never {}
  for (const step of []) {}
}
function* generate() {}
function over(a: string): void;
function over(a: number): void;
function over(a: unknown) {}
declare function ambient(): void;
export default async function main() {}
export abstract class Shape<T> extends Base {
  static count = 0;
  #secret: string;
  "quoted" = 1;
  handler = () => {};
  constructor(private readonly size: number) { super(); }
  get area() { return 0; }
  set area(value) {}
  abstract draw(): void;
  resize(by: string): void;
  resize(by: unknown) {}
  #run() {}
  [Symbol.iterator]() {}
  static { const inside = 1; }
}
class Plain {}
const Expression = class Named { method() {} };
interface Props { member: string; method2(): void; new (): Props; }
type Alias = { key: string; act(): void };
enum Color { Red }
declare const enum Fast { One }
const arrow = async () => {};
let later = function () {};
var generator = function* named() {};
const typed: () => void = () => {};
const wrapped = (() => {}) as () => void;
const one = 1, two = 2;
let empty: string;
declare let declared: string;
const { a: renamed, b, c: { d }, ...rest } = one;
const { length } = () => {};
const [first, , [second = 1], { third = 2 }, ...others] = [];
if (one) { const block = 1; }
for (const loop of []) {}
for (const { x, y } of []) {}
for (let index = 0; ; ) {}
for (used of []) {}
const object = { shown() {}, get got() { return 1; }, hidden: () => {}, value: 1 };
namespace A.B { export const within = 1; function deep() {} }
declare module "some/module" { export const typedValue: string; }
declare global { interface Window { extra: string } }
module Old {}
import Shortcut = A.B;
export { one as uno };
export default () => {};
"#;
    let expected = [
        (
            Function,
            "outer",
            &source
                [source.find("function outer").unwrap()..source.find("\nfunction* gen").unwrap()],
        ),
        (Function, "inner", "function inner() {}"),
        (Function, "helper", "helper = () => local"),
        (Class, "Nested", "class Nested { field = 1; }"),
        (Value, "field", "field = 1"),
        (Function, "generate", "function* generate() {}"),
        (Function, "over", "function over(a: string): void;"),
        (Function, "over", "function over(a: number): void;"),
        (Function, "over", "function over(a: unknown) {}"),
        (Function, "ambient", "function ambient(): void;"),
        (Function, "main", "async function main() {}"),
        (
            Class,
            "Shape",
            &source[source.find("abstract class").unwrap()..source.find("\nclass Plain").unwrap()],
        ),
        (Value, "count", "static count = 0"),
        (Value, "#secret", "#secret: string"),
        (Value, "\"quoted\"", "\"quoted\" = 1"),
        (Value, "handler", "handler = () => {}"),
        (
            Function,
            "constructor",
            "constructor(private readonly size: number) { super(); }",
        ),
        (Function, "area", "get area() { return 0; }"),
        (Function, "area", "set area(value) {}"),
        (Function, "draw", "abstract draw(): void"),
        (Function, "resize", "resize(by: string): void"),
        (Function, "resize", "resize(by: unknown) {}"),
        (Function, "#run", "#run() {}"),
        (Function, "[Symbol.iterator]", "[Symbol.iterator]() {}"),
        (Class, "Plain", "class Plain {}"),
        (
            Value,
            "Expression",
            "Expression = class Named { method() {} }",
        ),
        (Function, "method", "method() {}"),
        (
            Type,
            "Props",
            "interface Props { member: string; method2(): void; new (): Props; }",
        ),
        (Type, "Alias", "type Alias = { key: string; act(): void };"),
        (Type, "Color", "enum Color { Red }"),
        (Type, "Fast", "const enum Fast { One }"),
        (Function, "arrow", "arrow = async () => {}"),
        (Function, "later", "later = function () {}"),
        (Function, "generator", "generator = function* named() {}"),
        (Function, "typed", "typed: () => void = () => {}"),
        (Value, "wrapped", "wrapped = (() => {}) as () => void"),
        (Value, "one", "one = 1"),
        (Value, "two", "two = 2"),
        (Value, "empty", "empty: string"),
        (Value, "declared", "declared: string"),
        (
            Value,
            "renamed",
            "{ a: renamed, b, c: { d }, ...rest } = one",
        ),
        (Value, "b", "{ a: renamed, b, c: { d }, ...rest } = one"),
        (Value, "d", "{ a: renamed, b, c: { d }, ...rest } = one"),
        (Value, "rest", "{ a: renamed, b, c: { d }, ...rest } = one"),
        (Value, "length", "{ length } = () => {}"),
        (
            Value,
            "first",
            "[first, , [second = 1], { third = 2 }, ...others] = []",
        ),
        (
            Value,
            "second",
            "[first, , [second = 1], { third = 2 }, ...others] = []",
        ),
        (
            Value,
            "third",
            "[first, , [second = 1], { third = 2 }, ...others] = []",
        ),
        (
            Value,
            "others",
            "[first, , [second = 1], { third = 2 }, ...others] = []",
        ),
        (Value, "block", "block = 1"),
        (Value, "loop", "loop"),
        (Value, "x", "{ x, y }"),
        (Value, "y", "{ x, y }"),
        (Value, "index", "index = 0"),
        (
            Value,
            "object",
            "object = { shown() {}, get got() { return 1; }, hidden: () => {}, value: 1 }",
        ),
        (Function, "shown", "shown() {}"),
        (Function, "got", "get got() { return 1; }"),
        (
            Module,
            "A.B",
            "namespace A.B { export const within = 1; function deep() {} }",
        ),
        (Value, "within", "within = 1"),
        (Function, "deep", "function deep() {}"),
        (
            Module,
            "some/module",
            "module \"some/module\" { export const typedValue: string; }",
        ),
        (Value, "typedValue", "typedValue: string"),
        (
            Module,
            "global",
            "declare global { interface Window { extra: string } }",
        ),
        (Type, "Window", "interface Window { extra: string }"),
        (Module, "Old", "module Old {}"),
    ];
    for kind in ["ts", "tsx"] {
        assert_declares(kind, source, &expected);
        let extraction = extract(kind, source).unwrap();
        assert_eq!(syntax(&extraction), &Capability::Available, "{kind}");
    }
}

#[test]
fn declares_everything_javascript_does() {
    let source = r"#!/usr/bin/env node
function outer(parameter) { const local = 1; }
async function* stream() {}
class Shape extends Base {
  static count = 0;
  #secret;
  handler = () => {};
  constructor() { super(); }
  #run() {}
  static { const inside = 1; }
}
const arrow = () => {};
var one = 1, { two, three: [four] } = {};
for (var loop in {}) {}
module.exports = { run() {}, one };
module.exports.other = function named() {};
export default class {}
";
    let pattern = "{ two, three: [four] } = {}";
    let expected = [
        (
            Function,
            "outer",
            "function outer(parameter) { const local = 1; }",
        ),
        (Function, "stream", "async function* stream() {}"),
        (
            Class,
            "Shape",
            &source[source.find("class Shape").unwrap()..source.find("\nconst arrow").unwrap()],
        ),
        (Value, "count", "static count = 0"),
        (Value, "#secret", "#secret"),
        (Value, "handler", "handler = () => {}"),
        (Function, "constructor", "constructor() { super(); }"),
        (Function, "#run", "#run() {}"),
        (Function, "arrow", "arrow = () => {}"),
        (Value, "one", "one = 1"),
        (Value, "two", pattern),
        (Value, "four", pattern),
        (Value, "loop", "loop"),
        (Function, "run", "run() {}"),
    ];
    assert_declares("js", source, &expected);
}

#[test]
fn declares_everything_jsx_does() {
    let source = r#"
export const Button = ({ label }) => <button type="button">{label}</button>;
function Panel() {
  const [open] = useState(false);
  return <><Button label={() => 1} /><p>{open}</p></>;
}
const element = <Panel />;
class Old { render() { return <Panel />; } }
"#;
    let expected = [
        (
            Function,
            "Button",
            r#"Button = ({ label }) => <button type="button">{label}</button>"#,
        ),
        (
            Function,
            "Panel",
            &source
                [source.find("function Panel").unwrap()..source.find("\nconst element").unwrap()],
        ),
        (Value, "element", "element = <Panel />"),
        (Class, "Old", "class Old { render() { return <Panel />; } }"),
        (Function, "render", "render() { return <Panel />; }"),
    ];
    for kind in ["js", "tsx"] {
        assert_declares(kind, source, &expected);
    }
}

#[test]
fn refers_to_every_import_and_call() {
    let shared = r#"
import whole from "./whole";
import * as every from './every';
import { some as part } from "pkg/some";
import "./effect";
import data from "./data.json" with { type: "json" };
export * from "./all";
export * as names from "./names";
export { one } from "./one";
export { local };
export const value = 1;
const lazy = import("./lazy");
const noted = import(/* a note */ "./noted");
const optioned = import("./optioned", { with: { type: "json" } });
const plain = import(`./plain`);
const dynamic = import(`./${name}`);
const unknown = import(name);
const required = require("./required");
const computed = require(name);
const escaped = require("./a\tb");
const nothing = require("");
plainCall();
optional?.();
new Created();
new space.Made;
tagged`text`;
a.b.member();
a?.chained();
a.b`x`;
(grouped)();
(() => {})();
list[0]();
outerCall(innerCall(), other.method(1));
produce()();
first().second();
require.resolve("./resolved");
import.meta.glob("./*.js");
class Child extends mixin(Parent) { #own() {} constructor() { super(); super.parent(); this.#own(); } }
"#;
    let shared_facts = [
        (Import, "./whole", r#"import whole from "./whole";"#),
        (Import, "./every", "import * as every from './every';"),
        (
            Import,
            "pkg/some",
            r#"import { some as part } from "pkg/some";"#,
        ),
        (Import, "./effect", r#"import "./effect";"#),
        (
            Import,
            "./data.json",
            r#"import data from "./data.json" with { type: "json" };"#,
        ),
        (Import, "./all", r#"export * from "./all";"#),
        (Import, "./names", r#"export * as names from "./names";"#),
        (Import, "./one", r#"export { one } from "./one";"#),
        (Import, "./lazy", r#"import("./lazy")"#),
        (Import, "./noted", r#"import(/* a note */ "./noted")"#),
        (
            Import,
            "./optioned",
            r#"import("./optioned", { with: { type: "json" } })"#,
        ),
        (Import, "./plain", "import(`./plain`)"),
        (Call, "import", "«import»(`./${"),
        (Call, "import", "«import»(name)"),
        (Import, "./required", r#"require("./required")"#),
        (Call, "require", "«require»(name)"),
        (Import, r"./a\tb", r#"require("./a\tb")"#),
        (Call, "plainCall", "plainCall"),
        (Call, "optional", "optional"),
        (Call, "Created", "Created"),
        (Call, "Made", "Made"),
        (Call, "tagged", "tagged"),
        (Call, "member", "member"),
        (Call, "chained", "chained"),
        (Call, "b", "«b»`x`"),
        (Call, "grouped", "grouped"),
        (Call, "outerCall", "outerCall"),
        (Call, "innerCall", "innerCall"),
        (Call, "method", "method"),
        (Call, "produce", "produce"),
        (Call, "first", "first"),
        (Call, "second", "second"),
        (Call, "resolve", "resolve"),
        (Call, "glob", "glob"),
        (Call, "mixin", "mixin"),
        (Call, "super", "super"),
        (Call, "parent", "parent"),
        (Call, "#own", "this.«#own»"),
    ];
    for kind in ["ts", "tsx", "js"] {
        assert_refers(kind, shared, &shared_facts);
    }

    let typed = r#"
import type { Only } from "./only";
import { type Inline, used } from "./inline";
import legacy = require("./legacy");
import Alias = A.B;
import "";
export type { Shape } from "./shape";
type Lazy = import("./types").Lazy;
type Loaded = typeof import("./loaded");
generic<string>(1);
sure!();
(cast as Caller)();
@Component({ selector: "x" })
class Marked { @Input() name = ""; @Plain other = build(); }
interface Signature { (): void; method(): void }
/// <reference path="./reference.d.ts" />
"#;
    let typed_facts = [
        (Import, "./only", r#"import type { Only } from "./only";"#),
        (
            Import,
            "./inline",
            r#"import { type Inline, used } from "./inline";"#,
        ),
        (
            Import,
            "./legacy",
            r#"import legacy = require("./legacy");"#,
        ),
        (
            Import,
            "./shape",
            r#"export type { Shape } from "./shape";"#,
        ),
        (Import, "./types", r#"import("./types")"#),
        (Import, "./loaded", r#"import("./loaded")"#),
        (Call, "generic", "generic"),
        (Call, "sure", "sure"),
        (Call, "cast", "cast"),
        (Call, "Component", "Component"),
        (Call, "Input", "Input"),
        (Call, "build", "build"),
    ];
    for kind in ["ts", "tsx"] {
        assert_refers(kind, typed, &typed_facts);
    }

    let elements = r#"
import { Panel } from "./panel";
const view = <Panel onOpen={() => open(1)} {...spread()}>{list.map((it) => <Item key={it} />)}</Panel>;
"#;
    let element_facts = [
        (Import, "./panel", r#"import { Panel } from "./panel";"#),
        (Call, "open", "«open»(1)"),
        (Call, "spread", "spread"),
        (Call, "map", "map"),
    ];
    for kind in ["tsx", "js"] {
        assert_refers(kind, elements, &element_facts);
    }

    let component = format!("<script setup lang=\"ts\">{typed}</script>\n");
    assert_refers("vue", &component, &typed_facts);
}

/// With type arguments, the grammar takes the operators before a call into its callee.
#[test]
fn finds_a_call_with_type_arguments_after_an_operator() {
    let source = r#"
async function f() {
  const user = await api.get<User>("/u");
  const module = await require<M>("./m");
  void load<T>(); !loaded<T>(); typeof a.type<T>(); -minus<T>(); delete gone<T>();
  void run!(1);
  one<T>(1) + two<T>(2);
  found ?? make<T>();
  await (await outer<T>()).inner<U>();
  await optional?.chain<T>();
  await (g)<T>();
  await /* a note */ noted<T>();
  await plain();
  (await unnamed)<T>();
  (left + right)<T>();
  (void 0, sequence)<T>();
  const later = async () => arrow<T>`x`;
  value = assigned<T>(1); value += added<T>(1);
  value ? first<T>() : second<T>();
}
"#;
    let facts = [
        (Call, "get", "get"),
        (Import, "./m", r#"require<M>("./m")"#),
        (Call, "load", "load"),
        (Call, "loaded", "loaded"),
        (Call, "type", "«type»<T>"),
        (Call, "minus", "minus"),
        (Call, "gone", "gone"),
        (Call, "run", "run"),
        (Call, "one", "one"),
        (Call, "two", "two"),
        (Call, "make", "make"),
        (Call, "outer", "outer"),
        (Call, "inner", "inner"),
        (Call, "chain", "chain"),
        (Call, "g", "(«g»)<T>"),
        (Call, "noted", "noted"),
        (Call, "plain", "plain"),
        (Call, "arrow", "arrow"),
        (Call, "assigned", "assigned"),
        (Call, "added", "added"),
        (Call, "first", "first"),
        (Call, "second", "second"),
    ];
    for kind in ["ts", "tsx"] {
        assert_refers(kind, source, &facts);
        assert_eq!(
            syntax(&extract(kind, source).unwrap()),
            &Capability::Available
        );
    }
}

/// The grammar reads some type arguments as comparisons, with no error.
#[test]
fn finds_a_call_the_grammar_reads_as_comparisons() {
    for (source, name) in [
        ("const Box = styled.div<Props>`color: red`;", "div"),
        ("const Box = styled.div<A | B>`red`;", "div"),
        ("const Box = styled.div<A & { b: C }>`red`;", "div"),
        ("const Box = styled.div<Pick<A>>`red`;", "div"),
        ("const Box = styled.div<Pick<A, 'b>'>>\n`red`;", "div"),
        ("gql<A, B>`red`;", "gql"),
        ("const q = await sql<Row>`select`;", "sql"),
        ("const q = first + sql<Row>`select`;", "sql"),
        ("const Box = styled.div<Props>`red`.trim;", "div"),
        ("const Box = styled.div<`a>`>`red`;", "div"),
        ("const Box = styled.div<A | ((b) => C)>`red`;", "div"),
    ] {
        for kind in ["ts", "tsx"] {
            assert_refers(kind, source, &[(Call, name, name)]);
        }
    }
    let source = r#"
const a = await vi.importActual<typeof import("./a")>("./a");
const b = require<typeof import("./b")>("./b");
const c = await require<P<P<A, B>>>( './c' );
const d = require<typeof import("./d")>(name);
const e = require<typeof import("./e")>(`./${name}`);
const f = other<typeof import("./f")>("./f");
const g = require<typeof import("./g")>("./g", 1);
"#;
    let facts = [
        (Call, "importActual", "importActual"),
        (Import, "./a", r#"import("./a")"#),
        (Import, "./b", r#"require<typeof import("./b")>("./b")"#),
        (Import, "./b", r#"import("./b")"#),
        (Import, "./c", "require<P<P<A, B>>>( './c' )"),
        (Call, "require", "«require»<typeof import(\"./d"),
        (Import, "./d", r#"import("./d")"#),
        (Call, "require", "«require»<typeof import(\"./e"),
        (Import, "./e", r#"import("./e")"#),
        (Call, "other", "other"),
        (Import, "./f", r#"import("./f")"#),
        (Call, "require", "«require»<typeof import(\"./g"),
        (Import, "./g", r#"import("./g")"#),
    ];
    for kind in ["ts", "tsx"] {
        assert_refers(kind, source, &facts);
    }
    assert_refers("js", "a<b>(c); a<b>`x`;", &[]);
    for source in [
        "a < b;",
        "a < b && c > (d);",
        "a < b - 1 || c > (d);",
        "a < b == c > (d);",
        "a < b >= (c);",
        "a < b >> (c);",
        "a << b >> (c);",
        "(a < b)(c);",
        "f(a < b - 1, c > (d));",
        "a < b / 2, c > (d);",
        "a < b && c > `x`;",
        "a < b ? c > `x` : d;",
        "a < b; c > `x`;",
        "a > `x`;",
        "f(a < b), c > `x`;",
        "a < `b` && b > `x`;",
        "a < (b) > c;",
    ] {
        let extraction = extract("ts", source).unwrap();
        let calls = extraction.facts.references.iter();
        assert!(
            calls.map(|it| it.name.as_str()).all(|name| name == "f"),
            "{source}"
        );
    }
}

/// The JavaScript grammar reads `await (…)` as a call when more follows it.
#[test]
fn takes_no_await_for_a_call() {
    let source = r#"
async function f() {
  const info = await (await fetch("x")).json();
  await (a)(1);
  await (load.b)`x`;
  await (require)("./m");
  await (1, c)();
  await (d);
  await (e)?.f();
  await (await (g).h)();
  awaited(); (await$.i)();
}
"#;
    let facts = [
        (Call, "fetch", "fetch"),
        (Call, "json", "json"),
        (Call, "a", "(«a»)"),
        (Call, "b", "load.«b»"),
        (Import, "./m", r#"(require)("./m")"#),
        (Call, "f", "?.«f»"),
        (Call, "awaited", "awaited"),
        (Call, "i", ".«i»)()"),
    ];
    for kind in ["js", "ts", "tsx"] {
        assert_refers(kind, source, &facts);
    }
}

#[test]
fn keeps_the_imports_the_grammar_has_no_rule_for() {
    // Both are valid TypeScript, which the grammar reads with an error.
    for (source, name, statement) in [
        (
            "load<typeof import(\"./module\")>();\n",
            "./module",
            "import(\"./module\")",
        ),
        (
            "export type * from \"./types\";\n",
            "./types",
            "export type * from \"./types\";",
        ),
    ] {
        let extraction = extract("ts", source).unwrap();
        let [reference] = located(source, &[(Import, name, statement)])
            .try_into()
            .unwrap();
        let named = |it: &Reference| (it.kind, it.name.to_string(), it.span);
        let found: Vec<_> = extraction.facts.references.iter().map(named).collect();
        assert!(found.contains(&reference), "{found:?}");
        assert!(matches!(syntax(&extraction), Capability::Partial(_)));
    }
}

#[test]
fn spans_slice_the_original_text() {
    let plain = "import { é } from \"./naïve🦀\";\nconst größe = \"🦀\";\nfunction 函数() {\n  größe.läuft(\"é\");\n}\n";
    let windows = plain.replace('\n', "\r\n");
    let marked = format!("\u{feff}{windows}");
    for source in [plain, &windows, &marked] {
        let end = if source == plain { "\n" } else { "\r\n" };
        for kind in ["ts", "tsx", "js"] {
            let extraction = extract(kind, source).unwrap();
            assert_eq!(syntax(&extraction), &Capability::Available);
            let file = SourceFile { kind, text: source };
            let declared = extraction.facts.declarations.iter();
            let declared: Vec<_> = declared
                .map(|it| {
                    (
                        it.name.to_string(),
                        file.slice(&it.span).unwrap().to_owned(),
                    )
                })
                .collect();
            let function = format!("function 函数() {{{end}  größe.läuft(\"é\");{end}}}");
            let expected = [("größe", "größe = \"🦀\""), ("函数", &function)];
            assert_eq!(
                declared,
                expected.map(|(a, b)| (a.to_owned(), b.to_owned()))
            );
            let referred = extraction.facts.references.iter();
            let referred: Vec<_> = referred
                .map(|it| (it.name.as_str(), file.slice(&it.span).unwrap()))
                .collect();
            let expected = [
                ("./naïve🦀", "import { é } from \"./naïve🦀\";"),
                ("läuft", "läuft"),
            ];
            assert_eq!(referred, expected);
        }
    }
}

#[test]
fn reads_both_scripts_of_a_component() {
    let source = "\u{feff}<!-- é <script>none()</script> -->\r
<template>\r
  <div title=\"</template>\" :class=\"a > b\"><template #slot><p>é</p></template></div>\r
  <script>inTemplate()</script>\r
</template>\r
<docs></docsy><script>inDocs()</script></docs>\r
<script lang=\"ts\">\r
import first from \"./first\";\r
export const shared: string = first(\"é🦀\");\r
</script>\r
<script setup lang='ts' generic=\"T extends Record<string, any>\">\r
const props = defineProps<{ item: T }>();\r
function open() { shared; }\r
</script >\r
<style>.a > .b { color: red }</style>\r
";
    assert_declares(
        "vue",
        source,
        &[
            (Value, "shared", "shared: string = first(\"é🦀\")"),
            (Value, "props", "props = defineProps<{ item: T }>()"),
            (Function, "open", "function open() { shared; }"),
        ],
    );
    assert_refers(
        "vue",
        source,
        &[
            (Import, "./first", "import first from \"./first\";"),
            (Call, "first", "= «first»("),
            (Call, "defineProps", "defineProps"),
        ],
    );
    assert_eq!(
        syntax(&extract("vue", source).unwrap()),
        &Capability::Available
    );
}

/// Vue reads no tag in an interpolation or in the text of some elements.
#[test]
fn finds_the_script_after_any_template() {
    for template in [
        "{{ count<limit ? 'a' : 'b' }}",
        "<p>{{ a<b }}</p>",
        "<template #title>{{ a<b }}</template>",
        "{{ '</template>' }}",
        "{ {{ a<b }} }",
        "<code v-pre>{{ a</code>",
        "<p v-pre><p>{{</p>{{</p>{{ a<b }}",
        "<p v-pre><p></p>{{</p>",
        "<p v-pre />{{ a<b }}",
        "<textarea /><p></p>",
        "<textarea><b a=\"</textarea>",
        "<textarea><b </textarea>",
        "<title></template></title>",
        "<style>a<b</style>",
        "<script>if (a<b) '</template>'</script>",
        "<titles><template></template></titles>",
    ] {
        let script = "<script setup>one()</script>";
        for source in [
            format!("<template>{template}</template>{script}"),
            format!("{script}<template>{template}</template>"),
        ] {
            assert_refers("vue", &source, &[(Call, "one", "one")]);
            assert_eq!(
                syntax(&extract("vue", &source).unwrap()),
                &Capability::Available,
                "{source}"
            );
        }
    }
}

#[test]
fn a_component_says_the_language_of_each_script() {
    // Each body is one only its own grammars read without an error.
    let typed = "const a = <Shape>b;";
    let element = "const a = <b>{c}</b>;";
    let typed_element = "const a: B = <b>{c}</b>;";
    for (attribute, body) in [
        (" lang=\"ts\"", typed),
        (" lang=tsx", typed_element),
        (" lang='js'", element),
        (" lang = \"jsx\"", element),
        ("", element),
        (" lang=\"\"", element),
        (" setup", element),
    ] {
        let source = format!("<script{attribute}>{body}</script>");
        let extraction = extract("vue", &source).unwrap();
        assert_eq!(syntax(&extraction), &Capability::Available, "{source}");
        assert_eq!(extraction.facts.declarations.len(), 1, "{source}");
    }

    let other = "<script lang=\"coffee\">a = -> b</script>";
    let error = extract("vue", other).unwrap_err();
    assert_eq!(
        error.message,
        "It has a script in a language this adapter doesn't read."
    );
    let both = format!("{other}<script setup>open()</script>");
    let extraction = extract("vue", &both).unwrap();
    assert_eq!(extraction.facts.references.len(), 1);
    assert_eq!(
        syntax(&extraction),
        &Capability::Partial(text(
            "It has a script in a language this adapter doesn't read."
        ))
    );
}

#[test]
fn a_component_can_have_no_script_of_its_own() {
    for source in [
        "",
        "plain text < 3",
        "<template><p>one</p></template>",
        "<template />\n<style src=\"./a.css\" />",
        "<template lang=\"pug\">\np <template>\n</template>",
        "<script></script>",
        "<script/>",
        "<scripts>one()</scripts>",
    ] {
        let extraction = extract("vue", source).unwrap();
        assert!(extraction.facts.declarations.is_empty(), "{source}");
        assert!(extraction.facts.references.is_empty(), "{source}");
        assert!(extraction.diagnostics.is_empty(), "{source}");
        assert_eq!(syntax(&extraction), &Capability::Available, "{source}");
    }

    assert_refers(
        "vue",
        "<script src=\"./x.ts\">ignored()</script><script src='./y.ts' />",
        &[
            (Import, "./x.ts", "<script src=\"./x.ts\">"),
            (Import, "./y.ts", "<script src='./y.ts' />"),
        ],
    );
}

#[test]
fn a_component_that_is_cut_short_is_never_available() {
    for (source, start) in [
        ("<script>one()</script><script setup>two()", 22),
        ("<script>one()</script><script lang=\"ts", 22),
        ("<script>one()</script><template><p>", 22),
        (
            "<script>one()</script><!-- <script setup>two()</script>",
            22,
        ),
        ("<script>one()</script><p", 22),
        ("<script>one()</script><template>{{ a </template>", 22),
    ] {
        let extraction = extract("vue", source).unwrap();
        assert_eq!(extraction.facts.references.len(), 1, "{source}");
        assert!(
            matches!(syntax(&extraction), Capability::Partial(_)),
            "{source}"
        );
        let place = extraction.diagnostics[0].span.unwrap();
        assert_eq!(place.start, start, "{source}");
        // With nothing found before the cut, there is nothing to report.
        assert!(extract("vue", &source[22..]).is_err(), "{source}");
    }
    // An error in a script before the cut is the first of the two.
    let source = "<script>one(); const = ;</script><script setup>two()";
    let extraction = extract("vue", source).unwrap();
    let place = extraction.diagnostics[0].span.unwrap();
    assert!((15..24).contains(&place.start), "{place:?}");
}

#[test]
fn a_file_with_an_error_keeps_the_facts_around_it() {
    let source = "function a() { one(); }\nconst = ;\nfunction c() { three(); }\n";
    let extraction = extract("ts", source).unwrap();
    let declared = extraction.facts.declarations.iter();
    let names: Vec<_> = declared.map(|it| it.name.as_str()).collect();
    assert_eq!(names, ["a", "c"]);
    assert_eq!(
        syntax(&extraction),
        &Capability::Partial(text("The parser couldn't read part of this file."))
    );
    let [diagnostic] = extraction.diagnostics.as_slice() else {
        panic!("{:?}", extraction.diagnostics);
    };
    assert_eq!(
        diagnostic.message.as_str(),
        "The parser couldn't read this part of the file."
    );
    let place = diagnostic.span.unwrap();
    assert!((24..34).contains(&place.start), "{place:?}");

    let twice = extract("ts", &source.repeat(2)).unwrap();
    assert_eq!(twice.diagnostics.len(), 1);
    assert_eq!(
        twice.diagnostics[0].message.as_str(),
        "The parser couldn't read 2 parts of this file. This is the first."
    );
    assert_eq!(twice.diagnostics[0].span, Some(place));
}

#[test]
fn a_file_that_ends_too_early_is_never_available() {
    // The parser makes up the brace, so the tree has no error in it.
    let extraction = extract("ts", "function a() { one();").unwrap();
    assert_eq!(extraction.facts.references.len(), 1);
    assert!(matches!(syntax(&extraction), Capability::Partial(_)));
}

#[test]
fn a_file_with_nothing_to_read_fails_and_an_empty_one_does_not() {
    let error = extract("ts", "%%% @@@ ]]] ((").unwrap_err();
    assert_eq!(error.message, "The parser couldn't read it.");
    for kind in ["ts", "tsx", "js", "vue"] {
        let extraction = extract(kind, "").unwrap();
        assert_eq!(syntax(&extraction), &Capability::Available, "{kind}");
    }
    let error = extract("ts", &" ".repeat(2 * 1024 * 1024 + 1)).unwrap_err();
    assert_eq!(
        error.message,
        "It's too large to parse: the limit is 2097152 bytes."
    );
}

#[test]
fn finds_every_call_of_a_deep_file() {
    let depth = 100_000;
    let source = format!("{}1{}", "f(".repeat(depth), ")".repeat(depth));
    let extraction = extract("ts", &source).unwrap();
    assert_eq!(extraction.facts.references.len(), depth);
    let source = format!("const {}a{} = b;", "[".repeat(depth), "]".repeat(depth));
    let extraction = extract("js", &source).unwrap();
    assert_eq!(extraction.facts.declarations.len(), 1);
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
fn assert_calls(kind: &str, source: &str, expected: &[&str]) {
    let facts = extract(kind, source).unwrap().facts;
    let calls = facts.calls.as_ref().unwrap();
    let found: Vec<String> = calls.iter().map(|call| in_short(&facts, call)).collect();
    assert_eq!(found, expected, "{kind}: {source}");
}

#[test]
fn gives_what_is_written_in_each_call() {
    for kind in ["ts", "tsx", "js"] {
        for (source, expected) in [
            ("fetch('/é/jobs')", "fetch('/é/jobs')"),
            ("fetch(`/jobs/${id}/cancel`)", "fetch('/jobs/…/cancel')"),
            ("fetch(`${a}${b}`)", "fetch('……')"),
            ("fetch(``)", "fetch('')"),
            // What an escape stands for isn't read.
            (r"fetch('/a\u0062')", "fetch(…)"),
            (r"fetch(`/a\n${b}`)", "fetch(…)"),
            ("fetch(('/a'))", "fetch('/a')"),
            ("fetch('/a' + b)", "fetch(…)"),
            ("fetch(url, options)", "fetch(url, options)"),
            ("window.fetch('/a')", "window.fetch('/a')"),
            ("this.api.fetch('/a')", "….fetch('/a')"),
            ("const a = f()", "f() to a"),
            ("const { a } = f()", "f()"),
            ("f(...a, '/b')", "f(…, '/b') in part"),
            ("f`a`", "f() in part"),
            ("new F", "F()"),
            ("f(['a', [b]])", "f(['a', …])"),
            (
                "f({ method: 'POST', 'a-b': c, d, headers: { e: 1 } })",
                "f({method: 'POST', a-b: c, d: d, headers: …})",
            ),
            ("f({ ...a, method: 'POST' })", "f({method: 'POST', …})"),
            ("f({ [a]: 'POST' })", "f({…})"),
            ("f({ method() {} })", "f({…})"),
        ] {
            assert_calls(kind, source, &[expected]);
        }
    }
    assert_calls("ts", "f('/a' as string, b!)", &["f('/a', b)"]);
    assert_calls(
        "ts",
        "class A { @Get('/a') b() {} }",
        &["Get('/a') decorates"],
    );
    assert_calls("ts", "f(new A(), c.d())", &["f(A(), d())", "A()", "c.d()"]);
    // The references aren't in the order they're found in.
    assert_calls("ts", "a('1').b('2')", &["a('1')", "a().b('2')"]);
}

#[test]
fn says_which_called_names_the_file_gives_a_meaning() {
    for source in [
        "import fetch from 'a';",
        "import { fetch } from 'a';",
        "import { get as fetch } from 'a';",
        "import * as fetch from 'a';",
        "function fetch() {}",
        "function f() { const { fetch } = a; }",
        "const fetch = a;",
    ] {
        assert_calls(
            "ts",
            &format!("{source} fetch('/a')"),
            &["fetch('/a') bound"],
        );
    }
    // A method is no name that a plain call can reach.
    for source in [
        "import { fetch as get } from 'a';",
        "class A { fetch() {} }",
    ] {
        assert_calls("ts", &format!("{source} fetch('/a')"), &["fetch('/a')"]);
    }
    assert_calls("ts", "const fetch = a; b.fetch('/a')", &["b.fetch('/a')"]);
}

#[test]
fn says_which_names_are_written_but_not_called() {
    for (source, is_mentioned) in [
        ("fetch('/a')", false),
        ("window.fetch('/a')", false),
        ("fetch('/a'); fetch('/b')", false),
        ("class A { fetch() {} }", false),
        ("export default { fetch() { fetch('/a') } }", false),
        ("// fetch\n'fetch'", false),
        ("const send = fetch", true),
        ("fetch('/a'); send(fetch)", true),
        ("window.fetch", true),
        ("window['fetch']('/a')", true),
        ("fetch.call(window, '/a')", true),
        ("const { fetch } = a", true),
        ("const { fetch: send } = a", true),
        ("const a = { fetch }", true),
        ("const a = (fetch) => fetch('/a')", true),
        ("import { fetch as send } from 'a'", true),
    ] {
        for kind in ["ts", "tsx", "js"] {
            let facts = extract(kind, source).unwrap().facts;
            let mentions = facts.mentions.unwrap();
            assert_eq!(mentions.contains("fetch"), is_mentioned, "{kind}: {source}");
        }
    }
    // Each script of a component is read on its own.
    let source = "<script>fetch('/a')</script>\n<script setup>const send = fetch</script>\n";
    let facts = extract("vue", source).unwrap().facts;
    assert!(facts.mentions.unwrap().contains("fetch"));
}
