//! Which file each import leads to, and what the adapter says of the ones that lead to none.

use std::collections::BTreeMap;

use mergemap_language_core::{
    Capability, CapabilityName, FileFacts, Id, LanguageAnalyzer, Place, ProjectFile, ProjectIndex,
    ResolvedTarget, Side, SourceFile,
};
use mergemap_language_typescript::TypeScript;

const EMPTY: &str = "export {};\n";

/// What the adapter says of one side.
struct Linked {
    /// Each link as `from > to`, or `from > ?name` for one that leads nowhere.
    links: Vec<String>,
    semantics: BTreeMap<String, Capability>,
    /// The syntax and the semantics of each root.
    roots: BTreeMap<String, Vec<(CapabilityName, Capability)>>,
}

impl Linked {
    fn gaps(&self, path: &str) -> &str {
        reason(&self.semantics[path])
    }

    fn root_gaps(&self, path: &str) -> Vec<&str> {
        let reports = self.roots[path].iter();
        reports.map(|(_, status)| reason(status)).collect()
    }
}

/// Why a capability isn't `available`, or an empty text when it is.
fn reason(status: &Capability) -> &str {
    match status {
        Capability::Available => "",
        Capability::Partial(reason) | Capability::Unavailable(reason) => reason,
    }
}

/// The facts of a file, or nothing when no kind of the adapter claims it or it can't be read.
fn facts(adapter: &TypeScript, path: &str, text: &str) -> Option<FileFacts> {
    let name = path.rsplit('/').next().unwrap();
    let extension = name.rsplit('.').next().unwrap().to_owned();
    let kinds = adapter.descriptor().kinds;
    let mut named = kinds
        .iter()
        .filter(|kind| kind.filenames.iter().any(|it| it == name));
    let kind = named.next().or_else(|| {
        kinds
            .iter()
            .find(|kind| kind.extensions.contains(&extension))
    })?;
    let source = SourceFile {
        kind: &kind.id,
        text,
    };
    adapter.extract(&source).ok().map(|found| found.facts)
}

fn link(files: &[(&str, &str)]) -> Linked {
    let adapter = TypeScript::default();
    let ids: Vec<Id> = files
        .iter()
        .map(|(path, _)| Id::try_from(*path).unwrap())
        .collect();
    let facts: Vec<_> = files
        .iter()
        .map(|(path, text)| facts(&adapter, path, text))
        .collect();
    let files: Vec<_> = files
        .iter()
        .zip(ids.iter().zip(&facts))
        .map(|((path, _), (id, facts))| ProjectFile {
            id,
            path,
            facts: facts.as_ref(),
        })
        .collect();
    let index = ProjectIndex {
        side: Side::New,
        files: &files,
    };
    let resolution = adapter.resolve(&index).unwrap();
    let mut links = Vec::new();
    for edge in &resolution.edges {
        let from = files.iter().find(|file| *file.id == edge.source).unwrap();
        let name = &from.facts.unwrap().references[edge.reference].name;
        links.push(match &edge.target {
            ResolvedTarget::File(id) => format!("{} > {}", *edge.source, **id),
            ResolvedTarget::Unresolved => format!("{} > ?{}", *edge.source, **name),
            ResolvedTarget::Candidate(_) => panic!("the adapter never guesses"),
        });
    }
    let mut linked = Linked {
        links,
        semantics: BTreeMap::new(),
        roots: BTreeMap::new(),
    };
    for (place, report) in resolution.coverage {
        match place {
            Place::File(id) => {
                assert_eq!(report.capability, CapabilityName::Semantics);
                linked.semantics.insert(id.to_string(), report.status);
            }
            Place::Root(path) => {
                let reports = linked.roots.entry(path).or_default();
                reports.push((report.capability, report.status));
            }
        }
    }
    linked
}

/// Checks where each name leads from one file, in a repository of these files. A `?` stands for a
/// gap, and a `-` for a package from outside.
#[track_caller]
fn assert_leads(files: &[(&str, &str)], from: &str, expected: &[(&str, &str)]) {
    for (name, target) in expected {
        let import = format!("import {name:?};\n");
        let mut files = files.to_vec();
        files.push((from, &import));
        let found = link(&files);
        let links = found
            .links
            .iter()
            .filter(|link| link.starts_with(&format!("{from} > ")));
        let found: Vec<_> = links.collect();
        let expected = match *target {
            "-" => vec![],
            "?" => vec![format!("{from} > ?{name}")],
            target => vec![format!("{from} > {target}")],
        };
        assert_eq!(found, expected.iter().collect::<Vec<_>>(), "{name}");
    }
}

/// Files with no text of interest.
fn empty<'p>(paths: &[&'p str]) -> Vec<(&'p str, &'p str)> {
    paths.iter().map(|path| (*path, EMPTY)).collect()
}

#[test]
fn links_relative_imports() {
    let mut files = empty(&[
        "src/a.ts",
        "src/b.tsx",
        "src/c.d.ts",
        "src/d.js",
        "src/e.jsx",
        "src/f.vue",
        "src/g.mts",
        "src/h.cts",
        "src/both.ts",
        "src/both.js",
        "src/view.ts",
        "src/view.tsx",
        "src/built.mjs",
        "src/dir/index.ts",
        "src/dir.ts",
        "src/only/index.vue",
        "src/named/main.ts",
        "src/named/index.ts",
        "src/logo.svg",
        "src/style.css",
        "src/odd.js.ts",
        "top.ts",
        "index.ts",
        "src/index.ts",
        "src.ts",
    ]);
    files.push(("src/data.json", "{}"));
    files.push(("src/named/package.json", r#"{ "main": "./main" }"#));
    files.push(("src/loop/package.json", r#"{ "main": ".." }"#));
    assert_leads(
        &files,
        "src/from.ts",
        &[
            ("./a.ts", "src/a.ts"),
            ("./a", "src/a.ts"),
            ("./b", "src/b.tsx"),
            ("./c", "src/c.d.ts"),
            ("./d", "src/d.js"),
            ("./e", "src/e.jsx"),
            ("./f", "src/f.vue"),
            ("./f.vue", "src/f.vue"),
            ("./data", "src/data.json"),
            ("./data.json", "src/data.json"),
            // A JavaScript file that means the TypeScript file it's built from.
            ("./a.js", "src/a.ts"),
            ("./b.js", "src/b.tsx"),
            ("./b.jsx", "src/b.tsx"),
            ("./c.js", "src/c.d.ts"),
            ("./g.mjs", "src/g.mts"),
            ("./h.cjs", "src/h.cts"),
            ("./both.js", "src/both.ts"),
            ("./view.js", "src/view.ts"),
            ("./view.jsx", "src/view.tsx"),
            ("./built.mjs", "src/built.mjs"),
            ("./odd.js", "src/odd.js.ts"),
            // Folders, where a slash or a dot at the end rules a file out.
            ("./dir", "src/dir.ts"),
            ("./dir/", "src/dir/index.ts"),
            ("./dir/.", "src/dir/index.ts"),
            ("./only", "src/only/index.vue"),
            ("./named", "src/named/main.ts"),
            ("./loop", "src/index.ts"),
            (".", "src/index.ts"),
            ("./", "src/index.ts"),
            ("..", "index.ts"),
            ("../top", "top.ts"),
            ("../src/a", "src/a.ts"),
            // What a bundler reads is no part of the path.
            ("./logo.svg", "src/logo.svg"),
            ("./logo.svg?url", "src/logo.svg"),
            ("./a?worker", "src/a.ts"),
            ("./style.css", "src/style.css"),
            ("./gone", "?"),
            ("./a.vue", "?"),
            ("../../top", "?"),
            ("/src/a.ts", "?"),
        ],
    );
}

#[test]
fn links_aliases() {
    let config = r#"{ "compilerOptions": { "baseUrl": ".", "paths": {
        "exact": ["src/exact.ts"],
        "@/*": ["gone/*", "src/*"],
        "@/deep/*": ["deep/*"],
        "*.svg": ["images/*.svg"],
        "lost/*": ["nowhere/*"],
        "two*stars*": ["src/*"]
    } } }"#;
    let mut files = empty(&[
        "src/exact.ts",
        "src/one.ts",
        "src/deep/one.ts",
        "deep/one.ts",
        "images/a.svg",
        "lost/one.ts",
        "src/index.ts",
    ]);
    files.push(("tsconfig.json", config));
    assert_leads(
        &files,
        "src/from.ts",
        &[
            ("exact", "src/exact.ts"),
            ("@/one", "src/one.ts"),
            ("@/", "src/index.ts"),
            // The longest text before the `*` wins.
            ("@/deep/one", "deep/one.ts"),
            ("a.svg", "images/a.svg"),
            // An alias that leads nowhere leaves the import to `baseUrl`.
            ("lost/one", "lost/one.ts"),
            ("src/one", "src/one.ts"),
            ("twoXstarsY", "?"),
            ("exact/more", "?"),
        ],
    );

    // What TypeScript 6.0.3 gives when the alias and `baseUrl` come from two files.
    let alias = |target: &str| format!(r#""paths": {{ "@/*": ["{target}"] }}"#);
    let options = |settings: &str| format!(r#""compilerOptions": {{ {settings} }}"#);
    for (base, own, expected) in [
        (
            format!(r#""baseUrl": "..", {}"#, alias("src/*")),
            String::new(),
            "src/two.ts",
        ),
        (alias("src/*"), r#""baseUrl": ".""#.to_owned(), "src/two.ts"),
        (
            r#""baseUrl": ".""#.to_owned(),
            alias("src/*"),
            "config/src/two.ts",
        ),
        (alias("src/*"), String::new(), "config/src/two.ts"),
        (alias("${configDir}/src/*"), String::new(), "src/two.ts"),
        (
            format!(r#""baseUrl": "${{configDir}}/src", {}"#, alias("*")),
            String::new(),
            "src/two.ts",
        ),
    ] {
        let base = format!("{{ {} }}", options(&base));
        let own = format!(r#"{{ "extends": "./config/base", {} }}"#, options(&own));
        let mut files = empty(&["src/two.ts", "config/src/two.ts"]);
        files.extend([("tsconfig.json", own.as_str()), ("config/base.json", &base)]);
        assert_leads(&files, "src/a.ts", &[("@/two", expected)]);
    }

    let one = format!("{{ {} }}", options(&alias("./one/*")));
    let two = format!("{{ {} }}", options(&alias("./two/*")));
    let files = [
        ("one.json", one.as_str()),
        ("two.json", &two),
        ("one/x.ts", EMPTY),
        ("two/x.ts", EMPTY),
    ];
    // The last file extended wins, and one that isn't there is skipped.
    let list = r#"{ "extends": ["./one.json", "./two.json", "./gone.json"] }"#;
    let last = [&files[..], &[("tsconfig.json", list)]].concat();
    assert_leads(&last, "a.ts", &[("@/x", "two/x.ts")]);
    // A file extended twice counts at the place that comes first.
    let again = r#"{ "extends": ["./one.json", "./two.json", "./three.json"] }"#;
    let three = r#"{ "extends": "./one.json" }"#;
    let last = [
        &files[..],
        &[("tsconfig.json", again), ("three.json", three)],
    ]
    .concat();
    assert_leads(&last, "a.ts", &[("@/x", "one/x.ts")]);
    // A `jsconfig.json` counts only without a `tsconfig.json` beside it.
    let first = [&files[..], &[("jsconfig.json", one.as_str())]].concat();
    assert_leads(&first, "a.js", &[("@/x", "one/x.ts")]);
    let both = [&first[..], &[("tsconfig.json", two.as_str())]].concat();
    assert_leads(&both, "a.js", &[("@/x", "two/x.ts")]);
}

#[test]
fn reads_a_config_with_comments() {
    let config = "\u{feff}{\n// a comment with \"quotes\"\n\"compilerOptions\": { /* } */ \"paths\": \
        { \"//*\": [\"./src/*\", ], \"@/*\": [\"./s\\u0072c/*\" /* , */ , ], }, }, } // the end";
    let mut files = empty(&["src/a.ts"]);
    files.push(("tsconfig.json", config));
    assert_leads(&files, "b.ts", &[("@/a", "src/a.ts"), ("//a", "src/a.ts")]);

    // A setting of the wrong type is left out, and the others stay. The last of two counts.
    let config = r#"{ "extends": 1, "files": {}, "references": ["x", { "path": 2 }], "compilerOptions": {
        "baseUrl": [], "paths": { "@/*": ["./gone/*"], "@/*": ["./src/*"], "x": 1 } } }"#;
    files.push(("tsconfig.json", config));
    assert_leads(&files, "b.ts", &[("@/a", "src/a.ts"), ("x", "?")]);
    for text in ["{ nope", "", "[]", "null", "/*", "\"", "{} {}"] {
        files.push(("tsconfig.json", text));
        assert_leads(&files, "b.ts", &[("@/a", "?"), ("./src/a", "src/a.ts")]);
    }
}

#[test]
fn a_config_with_too_many_settings_reads_as_one_that_is_not_valid() {
    let config = |count: usize| {
        let aliases: Vec<_> = (0..count)
            .map(|at| format!(r#""{at}/*": ["./src/*"]"#))
            .collect();
        format!(
            r#"{{ "compilerOptions": {{ "paths": {{ {} }} }} }}"#,
            aliases.join(",")
        )
    };
    // An alias and its target are two settings.
    for (count, expected) in [(500, "src/a.ts"), (501, "?")] {
        let config = config(count);
        let files = [("src/a.ts", EMPTY), ("tsconfig.json", config.as_str())];
        assert_leads(&files, "b.ts", &[("7/a", expected)]);
    }

    // The same goes for the patterns of a package's `exports`.
    for (count, expected) in [(1000, "src/a.ts"), (1001, "?")] {
        let exports: Vec<_> = (0..count)
            .map(|at| format!(r#""./{at}/*": "./src/*""#))
            .collect();
        let package = format!(
            r#"{{ "name": "app", "exports": {{ {} }} }}"#,
            exports.join(",")
        );
        let files = [("src/a.ts", EMPTY), ("package.json", package.as_str())];
        assert_leads(&files, "b.ts", &[("app/7/a", expected)]);
    }
}

#[test]
fn nested_roots_keep_their_own_aliases() {
    let config = r#"{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }"#;
    let mut files = empty(&["p/src/b.ts", "p/q/src/b.ts", "p/q/deep/er/c.ts"]);
    files.extend([("p/tsconfig.json", config), ("p/q/tsconfig.json", config)]);
    assert_leads(&files, "p/src/a.ts", &[("@/b", "p/src/b.ts")]);
    assert_leads(&files, "p/q/deep/er/a.ts", &[("@/b", "p/q/src/b.ts")]);
    assert_leads(&files, "a.ts", &[("@/b", "?")]);
}

#[test]
fn a_file_has_the_first_config_that_includes_it() {
    let alias = |folder: &str, more: &str| {
        format!(r#"{{ "compilerOptions": {{ "paths": {{ "@/*": ["./{folder}/*"] }} }}, {more} }}"#)
    };
    let own = r#"{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./node" }] }"#;
    let app = alias(
        "one",
        r#""include": ["src"], "exclude": ["src/**/*.test.ts"]"#,
    );
    let node = alias(
        "two",
        r#""include": ["*.ts", "../vite.config.ts", "../src/a.test.ts"]"#,
    );
    let mut files = empty(&["one/x.ts", "node/two/x.ts"]);
    files.extend([
        ("tsconfig.json", own),
        ("tsconfig.app.json", app.as_str()),
        ("node/tsconfig.json", &node),
    ]);
    assert_leads(&files, "src/deep/a.vue", &[]);
    assert_leads(&files, "src/deep/a.ts", &[("@/x", "one/x.ts")]);
    assert_leads(&files, "vite.config.ts", &[("@/x", "node/two/x.ts")]);
    assert_leads(&files, "src/a.test.ts", &[("@/x", "node/two/x.ts")]);
    // No config includes it, so the root's own applies.
    assert_leads(&files, "other.ts", &[("@/x", "?")]);
    let inherits = alias("one", r#""include": ["nothing"]"#);
    files.push(("tsconfig.json", &inherits));
    assert_leads(&files, "other.ts", &[("@/x", "one/x.ts")]);

    // With no `exclude`, a config leaves out what its build writes.
    let all = alias("one", r#""references": [{ "path": "./node" }]"#);
    let all = all.replacen(r#""paths""#, r#""outDir": "./out", "paths""#, 1);
    let node = alias("two", r#""include": ["../out"]"#);
    files.extend([
        ("tsconfig.json", all.as_str()),
        ("node/tsconfig.json", &node),
    ]);
    assert_leads(&files, "other.ts", &[("@/x", "one/x.ts")]);
    assert_leads(&files, "out/a.ts", &[("@/x", "node/two/x.ts")]);
}

#[test]
fn links_packages_of_the_repository() {
    let files = [
        (
            "package.json",
            r#"{ "name": "root", "workspaces": ["packages/*", "!packages/out"] }"#,
        ),
        (
            "packages/app/package.json",
            r##"{ "name": "app", "imports": {
            "#inner": { "node": { "default": "./src/inner.ts" } }, "#in/*": "./src/*.ts", "#vue": "vue"
        }, "dependencies": { "by-version": "^1.0.0" }, "devDependencies": {
            "conditions": "workspace:*", "built": "workspace:^", "twice": "workspace:*",
            "bare": "workspace:*", "listed": "workspace:*", "aliased": "workspace:by-version@*"
        } }"##,
        ),
        ("packages/app/src/inner.ts", EMPTY),
        (
            "packages/by-version/package.json",
            r#"{ "name": "by-version", "main": "./lib" }"#,
        ),
        ("packages/by-version/lib/index.js", EMPTY),
        ("packages/out/package.json", r#"{ "name": "out" }"#),
        ("packages/out/index.ts", EMPTY),
        (
            "other/conditions/package.json",
            r#"{ "name": "conditions", "main": "./wrong.ts", "exports": {
            ".": { "browser": "./wrong.ts", "import": { "types": "./gone.d.ts", "default": "./right.ts" } },
            "./*": "./src/*.ts", "./exact": "./right.ts", "./hidden/*": null, "./*.css": "./css/*.css"
        } }"#,
        ),
        ("other/conditions/right.ts", EMPTY),
        ("other/conditions/wrong.ts", EMPTY),
        ("other/conditions/src/sub.ts", EMPTY),
        ("other/conditions/src/hidden/sub.ts", EMPTY),
        ("other/conditions/css/a.css", ""),
        (
            "other/built/package.json",
            r#"{ "name": "built", "exports": {
            ".": { "types": "./dist/index.d.ts" }, "./esm": "./dist/esm.mjs", "./view": "./dist/view.vue.js",
            "./types": "./types/only.d.ts", "./lost": "./out/index.js"
        } }"#,
        ),
        (
            "other/built/tsconfig.json",
            r#"{ "extends": "./tsconfig.base.json" }"#,
        ),
        (
            "other/built/tsconfig.base.json",
            r#"{ "compilerOptions": { "outDir": "${configDir}/dist", "declarationDir": "types" } }"#,
        ),
        ("other/built/src/index.ts", EMPTY),
        ("other/built/src/esm.ts", EMPTY),
        ("other/built/src/view.vue", ""),
        ("other/built/src/only.ts", EMPTY),
        ("other/bare/package.json", r#"{ "name": "bare" }"#),
        ("other/bare/index.js", EMPTY),
        ("other/bare/sub/index.ts", EMPTY),
        (
            "other/listed/package.json",
            r#"{ "name": "listed", "exports": ["./gone.ts", "./here.ts"] }"#,
        ),
        ("other/listed/here.ts", EMPTY),
        ("a/twice/package.json", r#"{ "name": "twice" }"#),
        ("a/twice/index.ts", EMPTY),
        ("b/twice/package.json", r#"{ "name": "twice" }"#),
        ("b/twice/index.ts", EMPTY),
        (
            "shared/package.json",
            r#"{ "name": "@x/config", "workspaces": 1 }"#,
        ),
        (
            "shared/base.json",
            r#"{ "compilerOptions": { "paths": { "~/*": ["${configDir}/src/*"] } } }"#,
        ),
        (
            "shared/tsconfig.json",
            r#"{ "compilerOptions": { "paths": { "!/*": ["${configDir}/src/*"] } } }"#,
        ),
    ];
    assert_leads(
        &files,
        "packages/app/src/a.ts",
        &[
            ("conditions", "other/conditions/right.ts"),
            ("conditions/sub", "other/conditions/src/sub.ts"),
            ("conditions/exact", "other/conditions/right.ts"),
            ("conditions/a.css", "other/conditions/css/a.css"),
            ("conditions/hidden/sub", "?"),
            ("conditions/wrong.ts", "?"),
            ("built", "other/built/src/index.ts"),
            ("built/esm", "other/built/src/esm.ts"),
            ("built/view", "other/built/src/view.vue"),
            ("built/types", "other/built/src/only.ts"),
            ("built/lost", "?"),
            ("bare", "other/bare/index.js"),
            ("bare/sub", "other/bare/sub/index.ts"),
            ("listed", "other/listed/here.ts"),
            // Two packages have the name, so neither is meant for sure.
            ("twice", "?"),
            ("aliased", "?"),
            // Members of one `workspaces` find each other by name alone.
            ("by-version", "packages/by-version/lib/index.js"),
            ("out", "?"),
            ("app/src/inner", "packages/app/src/inner.ts"),
            ("#inner", "packages/app/src/inner.ts"),
            ("#in/inner", "packages/app/src/inner.ts"),
            ("#vue", "?"),
            ("#gone", "?"),
        ],
    );
    // The workspace's own files find its members, and a folder outside of it finds none.
    assert_leads(
        &files,
        "tool.ts",
        &[("by-version", "packages/by-version/lib/index.js")],
    );
    assert_leads(&files, "packages/out/b.ts", &[("by-version", "?")]);
    // A package finds itself by its name, wherever it is.
    let expected = [("conditions", "?"), ("bare/sub", "other/bare/sub/index.ts")];
    assert_leads(&files, "other/bare/b.ts", &expected);

    // A config can extend one that a package of the repository holds.
    for (name, import) in [
        ("@x/config/base.json", "~/x"),
        ("@x/config/base", "~/x"),
        ("@x/config", "!/x"),
    ] {
        let config = format!(r#"{{ "extends": "{name}" }}"#);
        let mut files = files.to_vec();
        files.extend([
            (
                "web/package.json",
                r#"{ "devDependencies": { "@x/config": "workspace:*" } }"#,
            ),
            ("web/tsconfig.json", &config),
            ("web/src/x.ts", EMPTY),
        ]);
        assert_leads(&files, "web/a.ts", &[(import, "web/src/x.ts")]);
    }
}

#[test]
fn a_package_from_outside_is_no_gap() {
    let files = [
        (
            "package.json",
            r#"{ "dependencies": { "above": "1" }, "optionalDependencies": { "maybe": "1" } }"#,
        ),
        (
            "app/package.json",
            r#"{ "name": "app", "dependencies": { "vue": "3", "taken": "^1.0.0" },
            "peerDependencies": { "@x/peer": "*" }, "devDependencies": { "@types/estree": "1", "@types/x__typed": "1" } }"#,
        ),
        ("other/package.json", r#"{ "name": "taken" }"#),
    ];
    assert_leads(
        &files,
        "app/a.ts",
        &[
            ("vue", "-"),
            ("vue/dist/vue.js", "-"),
            ("vue?raw", "-"),
            ("above", "-"),
            ("maybe", "-"),
            ("@x/peer/sub", "-"),
            ("estree", "-"),
            ("@x/typed", "-"),
            ("fs", "-"),
            ("fs/promises", "-"),
            ("node:test", "-"),
            ("node:anything", "-"),
            ("test", "?"),
            ("fs/other", "?"),
            ("left-pad", "?"),
            ("@x", "?"),
            ("virtual:pages", "?"),
            ("https://example.com/a.js", "?"),
            // It has the name of a package here that it may not mean.
            ("taken", "?"),
        ],
    );
    assert_leads(&files, "b.ts", &[("vue", "?")]);
}

#[test]
fn a_local_declaration_is_never_exempt() {
    let above = r#"{ "dependencies": { "a": "^1.0.0", "b": "1", "events": "link:../events" } }"#;
    for range in [
        "workspace:*",
        "file:../a",
        "link:../a",
        "portal:../a",
        "../a",
        "./a",
        "/a",
        "~/a",
    ] {
        let own = format!(
            r#"{{ "peerDependencies": {{ "a": "{range}" }}, "dependencies": {{ "a": "^1.0.0" }} }}"#
        );
        let files = [("package.json", above), ("app/package.json", own.as_str())];
        let expected = [
            ("a", "?"),
            ("a/sub", "?"),
            ("b", "-"),
            ("events", "?"),
            ("node:events", "-"),
        ];
        assert_leads(&files, "app/a.ts", &expected);
    }
    // A version that starts with a tilde is no path.
    let files = [("package.json", r#"{ "dependencies": { "a": "~1.2.0" } }"#)];
    assert_leads(&files, "a.ts", &[("a", "-")]);
}

#[test]
fn says_what_it_cannot_link() {
    let found = link(&[
        (
            "whole.ts",
            "import './a.vue';\nloader.require(name);\nf();\n",
        ),
        ("one.ts", "import './gone';\nimport(name);\n"),
        (
            "two.js",
            "require('./gone'); require('./lost'); require(a); import(`${b}`);\nrequire();\n",
        ),
        ("empty.ts", "import(''); import '';\n"),
        ("cut.ts", "import './whole';\nconst = ;\n"),
        (
            "a.vue",
            "<script lang=\"ts\">\nimport './whole';\n</script>\n<script lang=\"coffee\">\nx\n</script>\n",
        ),
        ("notes.md", "import './gone';\n"),
        ("data.json", "{}"),
    ]);
    assert_eq!(found.gaps("whole.ts"), "");
    assert_eq!(
        found.gaps("one.ts"),
        "1 unresolved reference. 1 import is only known at run time."
    );
    assert_eq!(
        found.gaps("two.js"),
        "2 unresolved references. 3 imports are only known at run time."
    );
    // A name that is empty can be in no edge, and is counted all the same.
    assert_eq!(found.gaps("empty.ts"), "2 unresolved references.");
    let cut = "Part of this file couldn't be read, so it may import more.";
    assert_eq!(found.gaps("cut.ts"), cut);
    assert_eq!(found.gaps("a.vue"), cut);
    assert_eq!(
        found.semantics.len(),
        6,
        "only files with imports have a report"
    );
    assert_eq!(
        found.root_gaps(""),
        [
            "2 files could only be read in part.",
            "5 unresolved references. 4 imports are only known at run time. \
         2 files could only be read in part, so there may be more imports.",
        ]
    );
}

#[test]
fn each_root_has_its_own_record() {
    let found = link(&[
        ("p/tsconfig.json", "{}"),
        ("p/a.ts", "import './gone';\n"),
        ("p/q/jsconfig.json", "{ nope"),
        ("p/q/a.js", "import './b';\n"),
        ("p/q/b.js", EMPTY),
        ("unread/tsconfig.json", "{}"),
        ("unread/a.vue", "<script lang=\"coffee\">\nx\n</script>\n"),
        ("mixed/tsconfig.json", "{}"),
        ("mixed/a.vue", "<script lang=\"coffee\">\nx\n</script>\n"),
        ("mixed/b.ts", EMPTY),
        ("bare/tsconfig.json", "{}"),
    ]);
    let paths: Vec<_> = found.roots.keys().map(String::as_str).collect();
    // No source file is outside of every root, so the repository's own has no record.
    assert_eq!(paths, ["bare", "mixed", "p", "p/q", "unread"]);
    assert_eq!(found.root_gaps("bare"), ["", ""]);
    assert_eq!(found.root_gaps("p"), ["", "1 unresolved reference."]);
    assert_eq!(found.root_gaps("p/q"), ["", ""]);
    let unread = [
        "1 file couldn't be read.",
        "1 file couldn't be read, so there may be more imports.",
    ];
    assert_eq!(found.root_gaps("unread"), unread);
    assert_eq!(found.root_gaps("mixed"), unread);
    let is_unavailable = |path: &str| {
        let mut reports = found.roots[path].iter();
        reports.all(|(_, status)| matches!(status, Capability::Unavailable(_)))
    };
    assert!(is_unavailable("unread"));
    assert!(!is_unavailable("mixed"));
}

#[test]
fn hostile_settings_cost_no_more_than_their_import() {
    let long = "a".repeat(5_000);
    let stars = "*".repeat(5_000);
    let nested = r#"{"default":"#.repeat(10_000) + r#""./a.ts""# + &"}".repeat(10_000);
    let package = format!(
        r#"{{ "name": "app", "exports": {{ "./*": "./{stars}", "./nested": {nested} }}, "workspaces": ["{stars}"] }}"#
    );
    let climbs = r#"{ "extends": "../../../../out", "references": [{ "path": "." }, { "path": "../.." }],
        "compilerOptions": { "baseUrl": "../..", "outDir": "../..", "rootDir": "/", "paths": { "@/*": ["../../../*"] } } }"#;
    let files = [
        ("package.json", package.as_str()),
        ("a.ts", EMPTY),
        ("tsconfig.json", climbs),
    ];
    let expected = [
        (long.as_str(), "?"),
        ("app/x", "?"),
        ("app/nested", "?"),
        ("@/x", "?"),
        ("./a", "a.ts"),
        ("%2e%2e/a", "?"),
        ("@", "?"),
        ("#", "?"),
        ("?", "?"),
    ];
    assert_leads(&files, "b.ts", &expected);

    // Each config extends the next one twice, and the last one the first.
    let configs: Vec<_> = (0..30)
        .map(|at| {
            let next = (at + 1) % 30;
            let config =
                format!(r#"{{ "extends": ["./tsconfig.{next}.json", "./tsconfig.{next}.json"] }}"#);
            (format!("tsconfig.{at}.json"), config)
        })
        .collect();
    let mut files: Vec<_> = configs
        .iter()
        .map(|(path, config)| (path.as_str(), config.as_str()))
        .collect();
    files.extend([
        ("tsconfig.json", r#"{ "extends": "./tsconfig.0.json" }"#),
        ("a.ts", EMPTY),
    ]);
    assert_leads(&files, "b.ts", &[("./a", "a.ts")]);
}

/// What a package's config extends can be a file that a build writes, and finding its source reads
/// the package's configs again.
#[test]
fn an_extends_through_a_package_ends() {
    let config = r#"{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }"#;
    let good = [("good/tsconfig.json", config), ("good/src/b.ts", EMPTY)];
    let own = r#"{ "name": "p" }"#;
    let unbuilt = r#"{ "name": "p", "exports": { "./base": "./dist/base.json" } }"#;
    let cases: [&[(&str, &str)]; 4] = [
        &[
            ("p/package.json", own),
            ("p/tsconfig.json", r#"{ "extends": "p/gone" }"#),
        ],
        &[
            ("p/package.json", unbuilt),
            ("p/tsconfig.json", r#"{ "extends": "p/base" }"#),
        ],
        &[
            ("p/package.json", own),
            (
                "p/tsconfig.json",
                r#"{ "extends": "p/tsconfig.base.json" }"#,
            ),
        ],
        &[
            (
                "p/package.json",
                r#"{ "name": "p", "dependencies": { "q": "workspace:*" } }"#,
            ),
            ("p/tsconfig.json", r#"{ "extends": "q/gone" }"#),
            (
                "q/package.json",
                r#"{ "name": "q", "dependencies": { "p": "workspace:*" } }"#,
            ),
            ("q/tsconfig.json", r#"{ "extends": "p/gone" }"#),
        ],
    ];
    for case in cases {
        let files = [&good[..], case, &[("p/a.ts", EMPTY)]].concat();
        assert_leads(&files, "good/src/a.ts", &[("@/b", "good/src/b.ts")]);
    }

    // A row of packages with no loop, where each extends a missing file of the next.
    let row: Vec<_> = (0..5_000)
        .map(|at| {
            let next = at + 1;
            let package =
                format!(r#"{{ "name": "p{at}", "dependencies": {{ "p{next}": "workspace:*" }} }}"#);
            let config = format!(r#"{{ "extends": "p{next}/gone" }}"#);
            (
                (format!("p{at}/package.json"), package),
                (format!("p{at}/tsconfig.json"), config),
            )
        })
        .collect();
    let mut files = good.to_vec();
    files.push(("p0/a.ts", EMPTY));
    for (package, config) in &row {
        files.extend([package, config].map(|(path, text)| (path.as_str(), text.as_str())));
    }
    assert_leads(&files, "good/src/a.ts", &[("@/b", "good/src/b.ts")]);
}

#[test]
fn an_extends_leads_to_the_source_of_a_config_that_a_build_writes() {
    let files = [
        (
            "p/package.json",
            r#"{ "name": "p", "exports": { "./*": ["./gone/*.json", "./dist/*.json"] } }"#,
        ),
        (
            "p/tsconfig.json",
            r#"{ "extends": "./tsconfig.build", "compilerOptions": { "rootDir": "configs" } }"#,
        ),
        (
            "p/tsconfig.build.json",
            r#"{ "compilerOptions": { "outDir": "dist" } }"#,
        ),
        (
            "p/configs/base.json",
            r#"{ "compilerOptions": { "paths": { "@/*": ["${configDir}/src/*"] } } }"#,
        ),
        (
            "q/package.json",
            r#"{ "devDependencies": { "p": "workspace:*" } }"#,
        ),
        ("q/tsconfig.json", r#"{ "extends": "p/base" }"#),
        ("q/src/b.ts", EMPTY),
    ];
    assert_leads(&files, "q/a.ts", &[("@/b", "q/src/b.ts")]);
}

#[test]
fn a_build_output_leads_to_a_source_beside_the_package() {
    let files = [
        (
            "p/package.json",
            r#"{ "name": "p", "main": "./dist/lib/i.js" }"#,
        ),
        (
            "p/tsconfig.json",
            r#"{ "compilerOptions": { "outDir": "dist" } }"#,
        ),
        ("p/lib/i.ts", EMPTY),
        (
            "q/package.json",
            r#"{ "devDependencies": { "p": "workspace:*" } }"#,
        ),
    ];
    assert_leads(&files, "q/a.ts", &[("p", "p/lib/i.ts")]);

    // The folder can come from a config that another package holds.
    let shared = [
        (
            "p/package.json",
            r#"{ "name": "p", "main": "./dist/lib/i.js", "dependencies": { "c": "workspace:*" } }"#,
        ),
        ("p/tsconfig.json", r#"{ "extends": "c/base" }"#),
        ("c/package.json", r#"{ "name": "c" }"#),
        (
            "c/base.json",
            r#"{ "compilerOptions": { "outDir": "${configDir}/dist" } }"#,
        ),
    ];
    let files = [&files[2..], &shared].concat();
    assert_leads(&files, "q/a.ts", &[("p", "p/lib/i.ts")]);
}

/// Links to the first of these files, then to the next once that one is gone, and so on.
fn assert_first_wins(others: &[(&str, &str)], from: &str, name: &str, paths: &[&str]) {
    for at in 0..paths.len() {
        let files = [others, &empty(&paths[at..])].concat();
        assert_leads(&files, from, &[(name, paths[at])]);
    }
}

#[test]
fn endings_have_an_order() {
    let added = [
        "x.ts", "x.tsx", "x.d.ts", "x.js", "x.jsx", "x.json", "x.vue",
    ];
    assert_first_wins(&[], "a.ts", "./x", &added);
    assert_first_wins(&[], "a.ts", "./x.js", &["x.ts", "x.tsx", "x.d.ts", "x.js"]);
    assert_first_wins(
        &[],
        "a.ts",
        "./x.jsx",
        &["x.tsx", "x.ts", "x.d.ts", "x.jsx"],
    );
    assert_first_wins(&[], "a.ts", "./x.mjs", &["x.mts", "x.d.mts", "x.mjs"]);
    assert_first_wins(&[], "a.ts", "./x.cjs", &["x.cts", "x.d.cts", "x.cjs"]);
}

/// A package that `q/a.ts` can import.
fn package(settings: &str) -> [(String, String); 2] {
    let user = r#"{ "devDependencies": { "p": "workspace:*" } }"#;
    let package = format!(r#"{{ "name": "p", {settings} }}"#);
    [("q/package.json", user), ("p/package.json", &package)]
        .map(|(path, text)| (path.to_owned(), text.to_owned()))
}

fn assert_package_leads(settings: &str, files: &[(&str, &str)], name: &str, expected: &str) {
    let package = package(settings);
    let package = package.each_ref().map(|(path, text)| (&**path, &**text));
    assert_leads(&[&package, files].concat(), "q/a.ts", &[(name, expected)]);
}

#[test]
fn a_package_has_one_main_file() {
    let settings = r#""main": "main.ts", "module": "module.ts", "source": "source.ts",
        "typings": "typings.ts", "types": "types.ts""#;
    let package = package(settings);
    let package = package.each_ref().map(|(path, text)| (&**path, &**text));
    let paths = [
        "p/types.ts",
        "p/typings.ts",
        "p/source.ts",
        "p/module.ts",
        "p/main.ts",
        "p/index.ts",
    ];
    assert_first_wins(&package, "q/a.ts", "p", &paths);
}

#[test]
fn exports_lead_through_the_conditions_of_a_source() {
    let files = empty(&["p/right.ts", "p/wrong.ts", "p/src/m.mts", "p/src/c.cts"]);
    for condition in [
        "types",
        "source",
        "import",
        "require",
        "node",
        "module",
        "development",
        "default",
    ] {
        let exports =
            format!(r#""exports": {{ "browser": "./wrong.ts", "{condition}": "./right.ts" }}"#);
        assert_package_leads(&exports, &files, "p", "p/right.ts");
    }
    // A target with no `./` is another package.
    assert_package_leads(r#""exports": "right.ts""#, &files, "p", "?");

    let built = r#""exports": { "./m": "./dist/m.d.mts", "./c": "./dist/c.d.cts" }"#;
    let config = r#"{ "compilerOptions": { "outDir": "dist" } }"#;
    let files = [&files[..], &[("p/tsconfig.json", config)]].concat();
    assert_package_leads(built, &files, "p/m", "p/src/m.mts");
    assert_package_leads(built, &files, "p/c", "p/src/c.cts");

    // Only the first 100 targets of an entry count.
    for (gone, expected) in [(99, "p/right.ts"), (100, "?")] {
        let gone = r#""./gone.ts", "#.repeat(gone);
        let exports = format!(r#""exports": [{gone}"./right.ts"]"#);
        assert_package_leads(&exports, &files, "p", expected);
    }
}

#[test]
fn a_package_is_found_by_every_way_to_declare_it() {
    let files = empty(&["p/index.ts", "p/esm/b.ts"]);
    let with = |package: &str| {
        let own = [("p/package.json", r#"{ "name": "p" }"#)];
        let user = [("q/package.json", package)];
        assert_leads(
            &[&files[..], &own, &user].concat(),
            "q/a.ts",
            &[("p", "p/index.ts")],
        );
    };
    // One list can name a range that another list says is here.
    with(r#"{ "dependencies": { "p": "workspace:*" }, "peerDependencies": { "p": "^1.0.0" } }"#);
    with(r#"{ "dependencies": { "p": "^1.0.0" }, "devDependencies": { "p": "workspace:*" } }"#);

    // `workspaces` can be an object, and one with over 1,000 patterns reads as missing.
    let members = [
        ("p/package.json", r#"{ "name": "p" }"#),
        ("q/package.json", r#"{ "name": "q" }"#),
    ];
    for (gone, expected) in [(0, "p/index.ts"), (998, "p/index.ts"), (999, "?")] {
        let gone = r#""gone", "#.repeat(gone);
        let root = format!(r#"{{ "workspaces": {{ "packages": [{gone}"p", "q"] }} }}"#);
        let files = [&files[..], &members, &[("package.json", root.as_str())]].concat();
        assert_leads(&files, "q/a.ts", &[("p", expected)]);
    }

    // A `package.json` with no name, as beside a build, is no package of its own.
    let nested = [("p/esm/package.json", r#"{ "type": "module" }"#)];
    let files = [&files[..], &members, &nested].concat();
    assert_leads(&files, "p/esm/a.ts", &[("p", "p/index.ts")]);
}
