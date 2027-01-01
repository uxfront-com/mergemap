//! Which file each import leads to, and what the adapter says of the ones that lead to none.

use std::{collections::BTreeMap, fmt::Write};

use mergemap_language_core::{
    Capability, CapabilityName, FileFacts, Id, LanguageAnalyzer, Place, ProjectFile, ProjectIndex,
    ResolvedTarget, Side, SourceFile,
};
use mergemap_language_python::Python;

const PROJECT: &str = "[project]\n";
/// Stands for a text that no adapter was given.
const UNREAD: &str = "unread";

/// What the adapter says of one side.
struct Linked {
    /// Each link as `from > to`, `from > ~to` for a guess, or `from > ?name` for one that leads
    /// nowhere.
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
fn facts(adapter: &Python, path: &str, text: &str) -> Option<FileFacts> {
    let name = path.rsplit('/').next().unwrap();
    if text == UNREAD {
        return None;
    }
    let kind = match name.rsplit_once('.') {
        _ if name == "pyproject.toml" => "settings",
        Some((_, "py" | "pyi")) => "python",
        _ => return None,
    };
    let source = SourceFile { kind, text };
    adapter.extract(&source).ok().map(|found| found.facts)
}

fn link(files: &[(&str, &str)]) -> Linked {
    let adapter = Python::default();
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
            ResolvedTarget::Candidate(id) => format!("{} > ~{}", *edge.source, **id),
            ResolvedTarget::Unresolved => format!("{} > ?{}", *edge.source, **name),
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

/// Checks where each statement leads from one file, in a repository of these files. Its targets
/// have a space between them. A `~` is before a guess, a `?` stands for a gap and a `-` for
/// whatever is from outside.
#[track_caller]
fn assert_leads(files: &[(&str, &str)], from: &str, expected: &[(&str, &str)]) {
    for (statement, targets) in expected {
        let mut files = files.to_vec();
        files.retain(|(path, _)| *path != from);
        files.push((from, statement));
        let found = link(&files);
        let start = format!("{from} > ");
        let links = found.links.iter().filter_map(|it| it.strip_prefix(&start));
        let found: Vec<&str> = links
            .map(|to| if to.starts_with('?') { "?" } else { to })
            .collect();
        let expected: Vec<&str> = targets.split(' ').filter(|it| *it != "-").collect();
        assert_eq!(found, expected, "{from}: {statement}");
    }
}

/// Files with no text.
fn empty<'p>(paths: &[&'p str]) -> Vec<(&'p str, &'p str)> {
    paths.iter().map(|path| (*path, "")).collect()
}

#[test]
fn links_relative_imports() {
    let files = empty(&[
        "app/__init__.py",
        "app/one.py",
        "app/sub/__init__.py",
        "app/sub/two.py",
        "app/sub/deep/__init__.py",
        "app/sub/deep/three.py",
        "top.py",
        // The same names elsewhere.
        "one.py",
        "two.py",
        "three.py",
    ]);
    assert_leads(
        &files,
        "app/sub/deep/main.py",
        &[
            ("from .three import x", "app/sub/deep/three.py"),
            ("from . import three", "app/sub/deep/three.py"),
            ("from . import *", "app/sub/deep/__init__.py"),
            ("from .. import two", "app/sub/two.py"),
            ("from ..two import x", "app/sub/two.py"),
            ("from ... import one", "app/one.py"),
            ("from ...one import x, y", "app/one.py app/one.py"),
            ("from ...sub import *", "app/sub/__init__.py"),
            ("from ...sub.two import x", "app/sub/two.py"),
            ("from ...sub import two as renamed", "app/sub/two.py"),
            ("from .... import top", "top.py"),
            ("from ....app import one", "app/one.py"),
        ],
    );
    // In a package's own file, one dot is the package.
    assert_leads(
        &files,
        "app/sub/__init__.py",
        &[
            ("from . import two", "app/sub/two.py"),
            ("from .two import x", "app/sub/two.py"),
            ("from ..one import x", "app/one.py"),
        ],
    );
}

#[test]
fn a_relative_import_is_never_exempt() {
    let files = [
        (
            "pyproject.toml",
            "[project]\ndependencies = ['gone', 'yaml']",
        ),
        ("app/__init__.py", ""),
        ("gone.py", ""),
        ("os.py", ""),
    ];
    assert_leads(
        &files,
        "app/main.py",
        &[
            ("from .gone import x", "?"),
            ("from . import gone", "?"),
            ("from .os import path", "?"),
            ("from .yaml import x", "?"),
            ("from ... import x", "?"),
            ("from ...gone import x", "?"),
            ("from ..........app import main", "?"),
        ],
    );
}

#[test]
fn links_absolute_imports() {
    let top = empty(&["shop/__init__.py", "shop/cart.py", "docs/shop/cart.py"]);
    for from in ["main.py", "tests/test_cart.py", "shop/main.py"] {
        assert_leads(
            &top,
            from,
            &[
                ("import shop", "shop/__init__.py"),
                ("import shop.cart", "shop/cart.py"),
                (
                    "import shop.cart as c, shop",
                    "shop/cart.py shop/__init__.py",
                ),
                ("from shop.cart import x", "shop/cart.py"),
            ],
        );
    }
    let mut source = empty(&[
        "src/shop/__init__.py",
        "src/shop/cart.py",
        "other/shop/cart.py",
    ]);
    source.push(("pyproject.toml", PROJECT));
    for from in [
        "main.py",
        "tests/test_cart.py",
        "src/shop/main.py",
        "src/run.py",
    ] {
        assert_leads(&source, from, &[("import shop.cart", "src/shop/cart.py")]);
    }
    let mut nested = empty(&[
        "libs/a/shop/__init__.py",
        "libs/a/shop/cart.py",
        "shop/cart.py",
    ]);
    nested.push(("libs/a/pyproject.toml", PROJECT));
    for from in ["libs/a/main.py", "libs/a/tests/test_cart.py"] {
        assert_leads(
            &nested,
            from,
            &[("import shop.cart", "libs/a/shop/cart.py")],
        );
    }
    let named = [
        (
            "pyproject.toml",
            "[tool.pytest.ini_options]\npythonpath = ['lib', '.', '../out']",
        ),
        ("lib/shop/__init__.py", ""),
        ("lib/shop/cart.py", ""),
        ("other/shop/__init__.py", ""),
        ("other/shop/cart.py", ""),
        ("tools/helper.py", ""),
        ("helper/x.py", ""),
    ];
    assert_leads(
        &named,
        "tools/main.py",
        &[
            ("import shop.cart", "lib/shop/cart.py"),
            // `.` names no start further in than the file's own folder.
            ("import helper", "tools/helper.py"),
        ],
    );
}

#[test]
fn a_folder_where_modules_start_has_no_start_further_in() {
    // `import docker` in a provider of that name means the package from outside.
    let files = empty(&[
        "src/providers/docker/hook.py",
        "src/providers/docker/docker.py",
    ]);
    assert_leads(
        &files,
        "src/providers/docker/main.py",
        &[("import docker", "~src/providers/docker/docker.py")],
    );
    assert_leads(
        &empty(&["providers/docker/docker.py"]),
        "providers/docker/main.py",
        &[("import docker", "providers/docker/docker.py")],
    );
}

#[test]
fn a_file_named_like_a_standard_module_is_a_guess() {
    let files = [
        (
            "pyproject.toml",
            "[tool.pytest.ini_options]\npythonpath = 'lib'",
        ),
        ("queue.py", ""),
        ("time.py", ""),
        ("sys.py", ""),
        ("_thread.py", ""),
        ("src/calendar/__init__.py", ""),
        ("src/calendar/month.py", ""),
        ("lib/token.py", ""),
        ("string/folder.py", ""),
        ("tools/math.py", ""),
        ("tools/deep/types.py", ""),
    ];
    for from in ["main.py", "tools/main.py"] {
        assert_leads(
            &files,
            from,
            &[
                ("import queue", "~queue.py"),
                ("from queue import Queue", "~queue.py"),
                ("import calendar.month", "~src/calendar/month.py"),
                ("from calendar import month", "~src/calendar/month.py"),
                ("from calendar import gone", "-"),
                ("import token", "~lib/token.py"),
                ("import time, sys, _thread", "-"),
                ("import string.folder", "-"),
                ("import math", "-"),
                ("import types", "-"),
                ("import json.decoder, distutils", "-"),
                ("from __future__ import annotations", "-"),
            ],
        );
    }
    assert_leads(&files, "main.py", &[("from .queue import x", "queue.py")]);
}

#[test]
fn nested_projects_keep_their_own_packages() {
    let files = [
        ("one/pyproject.toml", PROJECT),
        ("one/app/__init__.py", ""),
        ("one/app/shared.py", ""),
        ("one/app/only.py", ""),
        ("two/setup.py", ""),
        ("two/app/__init__.py", ""),
        ("two/app/shared.py", ""),
        ("three/setup.cfg", ""),
        ("three/src/app/shared.py", ""),
    ];
    let shared = "import app.shared";
    assert_leads(&files, "one/main.py", &[(shared, "one/app/shared.py")]);
    assert_leads(
        &files,
        "two/main.py",
        &[(shared, "two/app/shared.py"), ("import app.only", "?")],
    );
    assert_leads(
        &files,
        "three/main.py",
        &[(shared, "three/src/app/shared.py")],
    );
    let found = link(&files);
    // Only a root with a Python file is one.
    let roots: Vec<_> = found.roots.keys().collect();
    assert_eq!(roots, ["one", "three", "two"]);
}

#[test]
fn some_files_mark_no_project() {
    let files = [
        // An ordinary module.
        ("core/__init__.py", ""),
        ("core/setup.py", ""),
        ("core/a.py", "import core.setup"),
        ("tools/pyproject.toml", "[tool.ruff]"),
        ("tools/b.py", "import core.setup"),
        // One that can't be read stands for a project.
        ("broken/pyproject.toml", "[project"),
        ("broken/c.py", ""),
        ("lost/pyproject.toml", UNREAD),
        ("lost/d.py", ""),
    ];
    let found = link(&files);
    let expected = ["core/a.py > core/setup.py", "tools/b.py > core/setup.py"];
    assert_eq!(found.links, expected);
    let roots: Vec<_> = found.roots.keys().collect();
    assert_eq!(roots, ["", "broken", "lost"]);
}

#[test]
fn links_each_imported_name() {
    let files = [
        (
            "a/__init__.py",
            "from .core import *\nfrom . import own\nfrom a import full as full\nimport a.named as named\n\
             from .gives import gives\nimport a.hidden as other\n\
             def made(): pass\nclass Kind: pass\nvalue: int\nhides = 1\n\
             try:\n    from . import either\nexcept ImportError:\n    either = None\n",
        ),
        (
            "a/core.py",
            "from .more import *\nfrom a import through\nfrom . import star_own\ntotal = 1\n",
        ),
        ("a/more.py", "from a.core import *\nfarthest = 1\n"),
        ("a/own.py", ""),
        ("a/full.py", ""),
        ("a/named.py", ""),
        ("a/hidden.py", ""),
        ("a/gives.py", "gives = 1"),
        ("a/hides.py", ""),
        ("a/either.py", ""),
        ("a/through.py", ""),
        ("a/star_own.py", ""),
        ("a/sub/__init__.py", ""),
        ("a/plain/x.py", ""),
        ("module.py", ""),
        ("folder/x.py", ""),
    ];
    assert_leads(
        &files,
        "main.py",
        &[
            ("from module import anything", "module.py"),
            (
                "from a import made, Kind, value",
                "a/__init__.py a/__init__.py a/__init__.py",
            ),
            ("from a import hides, gives", "a/__init__.py a/__init__.py"),
            (
                "from a import total, farthest",
                "a/__init__.py a/__init__.py",
            ),
            ("from a import other", "a/__init__.py"),
            ("from a import __name__", "a/__init__.py"),
            ("from a import sub, core", "a/sub/__init__.py a/core.py"),
            // The package asks itself for these, which binds no other name.
            (
                "from a import own, full, named",
                "a/own.py a/full.py a/named.py",
            ),
            (
                "from a import through, star_own",
                "a/through.py a/star_own.py",
            ),
            ("from a import either", "~a/either.py"),
            ("from a import gone", "?"),
            ("from a import plain", "?"),
            ("from folder import x", "folder/x.py"),
            ("from folder import gone", "?"),
            ("import folder", "?"),
            ("from folder import *", "?"),
            ("import a.made", "?"),
        ],
    );
}

#[test]
fn every_way_to_bind_a_name_counts() {
    for binding in [
        "import name",
        "import name.part",
        "import other as name",
        "from other import x as name",
        "from other import name",
        "def name(): pass",
        "class name: pass",
        "type name = int",
        "name = 1",
        "(a, [name, *b]) = 1",
        "a = name = 1",
        "name += 1",
        "name: int",
        "for name in x: pass",
        "for a, name in x: pass",
        "with x as name: pass",
        "with x as (a, name): pass",
        "try: pass\nexcept E as name: pass",
        "if (name := 1): pass",
        "match x:\n    case name: pass",
        "match x:\n    case {'a': [name, 1]}: pass",
        "match x:\n    case [*name]: pass",
        "match x:\n    case {**name}: pass",
        "match x:\n    case K(a=name): pass",
        "match x:\n    case K() as name: pass",
        "def f():\n    global name\n    name = 1",
        "if x:\n    while y:\n        name = 1",
    ] {
        let files = [("a/__init__.py", binding), ("a/name.py", "")];
        assert_leads(
            &files,
            "main.py",
            &[("from a import name", "a/__init__.py")],
        );
    }
    // A package can bind its own name too.
    let files = [("a/__init__.py", "import a"), ("a/a.py", "")];
    assert_leads(&files, "main.py", &[("from a import a", "a/__init__.py")]);
    for binding in [
        "def f(name):\n    name = 1",
        "class K:\n    name = 1",
        "x.name = 1",
        "def f():\n    from other import name",
        "f(name=1)",
        "[name for name in x]",
        "match x:\n    case other.name: pass",
    ] {
        let files = [("a/__init__.py", binding), ("a/name.py", "")];
        assert_leads(&files, "main.py", &[("from a import name", "a/name.py")]);
    }
}

#[test]
fn a_package_that_can_have_any_name_is_a_guess() {
    for source in [
        "def __getattr__(name): pass",
        "globals()['x'] = 1",
        "from outside import *",
        "from .gone import *",
        "from .unread import *",
        "x = 1\n$",
        "((((",
    ] {
        let files = [
            ("a/__init__.py", source),
            ("a/sub.py", ""),
            ("a/unread.py", "(((("),
        ];
        assert_leads(
            &files,
            "main.py",
            &[
                ("from a import anything", "~a/__init__.py"),
                ("from a import sub", "a/sub.py"),
                ("import a.anything", "?"),
            ],
        );
    }
    // Only the package's own `__getattr__` counts, since no `import *` takes it.
    let files = [
        ("a/__init__.py", "from .b import *"),
        ("a/b.py", "def __getattr__(name): pass"),
    ];
    assert_leads(&files, "main.py", &[("from a import anything", "?")]);
}

#[test]
fn a_package_can_be_in_several_places() {
    let extends = "__path__ = __import__('pkgutil').extend_path(__path__, __name__)";
    for first in [("lib/a/__init__.py", extends), ("lib/a/x.py", "")] {
        let files = [
            (
                "pyproject.toml",
                "[tool.pytest.ini_options]\npythonpath = ['lib', 'more']",
            ),
            first,
            ("lib/a/here.py", ""),
            ("more/a/there.py", ""),
            ("more/a/sub/deep.py", ""),
        ];
        assert_leads(
            &files,
            "main.py",
            &[
                ("import a.here, a.there", "lib/a/here.py more/a/there.py"),
                ("from a import there", "more/a/there.py"),
                ("import a.sub.deep", "more/a/sub/deep.py"),
                ("import a.gone", "?"),
            ],
        );
    }
    // Without that, the first place has all of it.
    let files = [
        ("a/__init__.py", ""),
        ("src/a/__init__.py", ""),
        ("src/a/there.py", ""),
    ];
    assert_leads(
        &files,
        "main.py",
        &[("import a.there", "?"), ("import a", "~a/__init__.py")],
    );
}

#[test]
fn takes_the_file_python_would() {
    let files = empty(&[
        "both.py",
        "both.pyi",
        "stub.pyi",
        "pair.py",
        "pair/__init__.pyi",
        "pair/__init__.py",
        "stubs/__init__.pyi",
        "stubs.py",
        "beside.py",
        "beside/x.py",
        "LOUD.PY",
    ]);
    assert_leads(
        &files,
        "main.py",
        &[
            ("import both", "both.py"),
            ("import stub", "stub.pyi"),
            ("import pair", "pair/__init__.py"),
            ("import stubs", "stubs/__init__.pyi"),
            ("import beside", "beside.py"),
            ("import beside.x", "?"),
            ("import LOUD", "-"),
        ],
    );
}

#[test]
fn links_to_the_projects_it_depends_on() {
    let files = [
        (
            "app/pyproject.toml",
            "[project]\nname = 'app'\ndependencies = ['My.Billing>=1', 'twice', 'requests']",
        ),
        (
            "libs/billing/pyproject.toml",
            "[project]\nname = 'my_billing'\ndependencies = ['money', 'app']",
        ),
        ("libs/billing/src/billing/__init__.py", ""),
        ("libs/billing/src/billing/api.py", ""),
        ("libs/money/pyproject.toml", "[project]\nname = 'money'"),
        ("libs/money/money.py", ""),
        ("libs/stray/pyproject.toml", "[project]\nname = 'stray'"),
        ("libs/stray/stray.py", ""),
        ("libs/stray/requests/__init__.py", ""),
        ("x/pyproject.toml", "[project]\nname = 'twice'"),
        ("x/twice.py", ""),
        ("y/pyproject.toml", "[project]\nname = 'twice'"),
        ("y/twice.py", ""),
    ];
    assert_leads(
        &files,
        "app/main.py",
        &[
            ("from billing import api", "libs/billing/src/billing/api.py"),
            ("import billing.gone", "?"),
            // Through the first one.
            ("import money", "libs/money/money.py"),
            // One that nobody declares is a guess.
            ("import stray", "~libs/stray/stray.py"),
            // One that is declared and isn't here is from outside, whatever has its name.
            ("import requests", "-"),
            ("import twice", "?"),
            ("import yaml", "-"),
        ],
    );
}

#[test]
fn looks_anywhere_only_for_one_file() {
    let files = empty(&[
        "a/tool.py",
        "b/other.py",
        "c/other.py",
        "d/package/__init__.py",
        "d/package/inside.py",
        "e/package/different.py",
    ]);
    assert_leads(
        &files,
        "main.py",
        &[
            ("import tool", "~a/tool.py"),
            ("import other", "?"),
            ("import package.inside", "~d/package/inside.py"),
            ("import package.different", "~e/package/different.py"),
            ("import package.gone", "?"),
            // A package holds it, so no import starts with its name.
            ("import inside", "-"),
        ],
    );
}

#[test]
fn says_what_it_cannot_link() {
    let found = link(&[
        ("one.py", "from .gone import a\nimport yaml"),
        ("two.py", "from .gone import a, b\n$\n__import__(x)"),
        ("three.py", "import one, os"),
        ("lost.py", "(((("),
        ("nested/pyproject.toml", PROJECT),
        ("nested/lost.py", "(((("),
        ("whole/pyproject.toml", PROJECT),
        ("whole/fine.py", "x = 1"),
        ("several/pyproject.toml", PROJECT),
        ("several/a.py", "from .gone import a\n__import__(x)\n$"),
        ("several/b.py", "from .gone import a\n__import__(x)\n$"),
        ("several/c.py", "(((("),
        ("several/d.py", "(((("),
    ]);
    assert_eq!(found.gaps("one.py"), "1 unresolved reference.");
    assert_eq!(
        found.gaps("two.py"),
        "2 unresolved references. 1 import is only known at run time. \
         Part of this file couldn't be read, so it may import more."
    );
    assert_eq!(found.semantics["three.py"], Capability::Available);
    assert!(!found.semantics.contains_key("lost.py"));
    assert_eq!(
        found.root_gaps(""),
        [
            "1 Python file couldn't be read. 1 Python file could only be read in part.",
            "3 unresolved references in Python files. \
             1 import in Python files is only known at run time. \
             1 Python file couldn't be read, so there may be more imports. \
             1 Python file could only be read in part, so there may be more imports.",
        ]
    );
    assert_eq!(
        found.root_gaps("several"),
        [
            "2 Python files couldn't be read. 2 Python files could only be read in part.",
            "2 unresolved references in Python files. \
             2 imports in Python files are only known at run time. \
             2 Python files couldn't be read, so there may be more imports. \
             2 Python files could only be read in part, so there may be more imports.",
        ]
    );
    let is_unavailable = |path: &str| {
        let mut reports = found.roots[path].iter();
        reports.all(|(_, status)| matches!(status, Capability::Unavailable(_)))
    };
    assert!(is_unavailable("nested"));
    assert!(!is_unavailable(""));
    assert_eq!(found.root_gaps("whole"), ["", ""]);
}

#[test]
fn a_guess_is_no_gap() {
    let found = link(&[("a/tool.py", ""), ("main.py", "import tool")]);
    assert_eq!(found.links, ["main.py > ~a/tool.py"]);
    assert_eq!(found.semantics["main.py"], Capability::Available);
}

#[test]
fn an_import_known_at_run_time_is_a_gap() {
    for source in [
        "import importlib\nimportlib.import_module(x)",
        "from importlib import import_module as load\nload(f'{x}')",
        "__import__(x)",
    ] {
        let found = link(&[("main.py", source)]);
        assert_eq!(
            found.gaps("main.py"),
            "1 import is only known at run time.",
            "{source}"
        );
    }
    let source = "__import__(x)\n__import__('sub')\n__import__(y)";
    let found = link(&[("main.py", source), ("sub.py", "")]);
    assert_eq!(
        found.gaps("main.py"),
        "2 imports are only known at run time."
    );
    assert_eq!(found.links, ["main.py > sub.py"]);
}

#[test]
fn imports_that_lead_in_a_ring_have_an_end() {
    let files = [
        ("a/__init__.py", "from b import *\nfrom a import *"),
        ("b/__init__.py", "from a import *\nfrom b.c import *\nx = 1"),
        ("b/c.py", "from b import *\ny = 1"),
    ];
    assert_leads(
        &files,
        "main.py",
        &[
            ("from a import x, y", "a/__init__.py a/__init__.py"),
            ("from a import z", "?"),
        ],
    );
    let files = [
        (
            "a/pyproject.toml",
            "[project]\nname = 'a'\ndependencies = ['b']",
        ),
        (
            "b/pyproject.toml",
            "[project]\nname = 'b'\ndependencies = ['a', 'b']",
        ),
        ("b/found.py", ""),
    ];
    assert_leads(
        &files,
        "a/main.py",
        &[("import found", "b/found.py"), ("import gone", "-")],
    );
}

#[test]
fn a_chain_of_stars_is_followed_up_to_a_limit() {
    /// As many as the adapter follows.
    const MOST: usize = 1000;
    let chain = |length: usize| {
        let mut files = vec![("a/__init__.py".to_owned(), "from .m1 import *".to_owned())];
        for at in 1..length {
            let source = format!("from .m{} import *\nname{at} = 1", at + 1);
            files.push((format!("a/m{at}.py"), source));
        }
        files.push((format!("a/m{length}.py"), "last = 1".to_owned()));
        files
    };
    for (length, last, other) in [
        (MOST - 1, "a/__init__.py", "?"),
        (MOST, "~a/__init__.py", "~a/__init__.py"),
    ] {
        let files = chain(length);
        let files = files
            .iter()
            .map(|(path, text)| (path.as_str(), text.as_str()));
        let files: Vec<_> = files.collect();
        assert_leads(
            &files,
            "main.py",
            &[
                ("from a import name998", "a/__init__.py"),
                ("from a import last", last),
                ("from a import gone", other),
            ],
        );
    }
}

#[test]
fn a_long_list_of_dependencies_has_an_end() {
    let mut files = vec![(
        "main.py".to_owned(),
        "import module0, module1999, module5000".to_owned(),
    )];
    let mut all = String::from("[project]\nname = 'all'\ndependencies = [");
    for at in 0..2000 {
        write!(all, "'p{at:04}',").unwrap();
        files.push((
            format!("p{at}/pyproject.toml"),
            format!("[project]\nname = 'p{at:04}'"),
        ));
        files.push((format!("p{at}/module{at}.py"), String::new()));
    }
    files.push(("pyproject.toml".to_owned(), all + "]"));
    let files = files
        .iter()
        .map(|(path, text)| (path.as_str(), text.as_str()));
    let found = link(&files.collect::<Vec<_>>());
    let expected = ["main.py > p0/module0.py", "main.py > ~p1999/module1999.py"];
    assert_eq!(found.links, expected);
}

#[test]
fn a_name_that_starts_in_too_many_folders_is_unresolved() {
    /// As many as the adapter looks in.
    const MOST: usize = 1000;
    for (count, expected) in [
        (MOST, "main.py > ~d0/same/only.py"),
        (MOST + 1, "main.py > ?same.only"),
    ] {
        let paths = (1..count).map(|at| format!("d{at}/same/other.py"));
        let paths: Vec<_> = paths.chain(["d0/same/only.py".to_owned()]).collect();
        let mut files = vec![("main.py", "import same.only")];
        files.extend(paths.iter().map(|path| (path.as_str(), "")));
        assert_eq!(link(&files).links, [expected]);
    }
}

#[test]
fn a_long_chain_of_projects_has_an_end() {
    /// As many as the adapter looks in. None of these but the last two has a module.
    const MOST: usize = 1000;
    let mut files = vec![(
        "p0/main.py".to_owned(),
        format!("import m{MOST}, m{}", MOST + 1),
    )];
    for at in 0..=MOST + 1 {
        files.push((
            format!("p{at}/pyproject.toml"),
            format!("[project]\nname = 'p{at}'\ndependencies = ['p{}']", at + 1),
        ));
    }
    for at in [MOST, MOST + 1] {
        files.push((format!("p{at}/m{at}.py"), String::new()));
    }
    let files = files
        .iter()
        .map(|(path, text)| (path.as_str(), text.as_str()));
    let found = link(&files.collect::<Vec<_>>());
    let expected = [
        "p0/main.py > p1000/m1000.py",
        "p0/main.py > ~p1001/m1001.py",
    ];
    assert_eq!(found.links, expected);
}
