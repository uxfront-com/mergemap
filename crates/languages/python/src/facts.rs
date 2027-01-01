//! The rules for what a file declares, imports and calls, and for the names its module binds.
//!
//! They visit every node once with a cursor, and never recurse: a tree can be as deep as its file
//! is long. A Tree-sitter query would leave matches out of a deep file without a word.

use std::ops::Range;

use mergemap_language_core::{
    Argument, ByteSpan, Call, Declaration, DeclarationKind, Piece, Reference, ReferenceKind, Text,
    Value,
};
use mergemap_parser_tree_sitter::{Node, Tree, TreeCursor};
use serde::{Deserialize, Serialize};

use crate::grammar::{Field, Grammar, Kind};

/// What one file's tree gave, in the order it starts in.
pub struct Findings {
    pub declarations: Vec<Declaration>,
    pub references: Vec<Reference>,
    pub calls: Vec<Call>,
    /// The places the parser couldn't read.
    pub unread: Vec<ByteSpan>,
    pub module: Module,
}

/// What `resolve` needs to know of a file that its references don't say. A reference goes by its
/// position.
#[derive(Default, Deserialize, PartialEq, Serialize)]
pub struct Module {
    /// How many imports name their module only when they run.
    pub at_run_time: usize,
    /// Whether part of the file couldn't be read.
    pub is_cut: bool,
    /// Each `from … import`, in order, with the length of the module's part of its name.
    pub from: Vec<(usize, usize)>,
    /// The names the module binds at its top level, in order, but for those in `kept`.
    pub binds: Vec<String>,
    /// The imports there that keep the last part of their name, like `from a import b`. Such a name
    /// can be a submodule and nothing else. In the order of the names.
    pub kept: Vec<(String, usize)>,
    /// Each `import *`.
    pub stars: Vec<usize>,
    /// Whether it calls `globals()`, which can bind any name.
    pub calls_globals: bool,
}

impl Module {
    pub fn binds(&self, name: &str) -> bool {
        let found = self
            .binds
            .binary_search_by(|bound| bound.as_str().cmp(name));
        found.is_ok()
    }

    /// How much of a reference's name is the module's, for one of a `from … import`.
    pub fn length_of(&self, reference: usize) -> Option<usize> {
        let found = self.from.binary_search_by_key(&reference, |(at, _)| *at);
        found.ok().map(|found| self.from[found].1)
    }

    /// The imports that keep this name.
    pub fn kept_as(&self, name: &str) -> impl Iterator<Item = usize> {
        let start = self.kept.partition_point(|(kept, _)| kept.as_str() < name);
        let same = self.kept[start..]
            .iter()
            .take_while(move |(kept, _)| kept == name);
        same.map(|(_, reference)| *reference)
    }
}

/// The name that stands for every name of a module in `from a import *`.
pub const STAR: &str = "*";

const LOADER: &str = "import_module";
const LOADER_MODULE: &str = "importlib";
const BUILT_IN_LOADER: &str = "__import__";

/// Finds everything the rules name in one file.
pub fn read(grammar: &Grammar, text: &str, tree: &Tree) -> Findings {
    let mut reader = Reader {
        grammar,
        text,
        loaders: Loaders::default(),
        scopes: Vec::new(),
        declarations: Vec::new(),
        references: Vec::new(),
        unread: Vec::new(),
        module: Module::default(),
        named: None,
        decorator: None,
    };
    // An import can come after the function that uses it, so these come first.
    if text.contains(LOADER_MODULE) {
        reader.find_loaders(tree);
    }
    for step in Steps::new(tree) {
        match step {
            Step::Into(node) => {
                reader.visit(node);
                reader.scopes.extend(reader.scope_of(node));
            }
            Step::OutOf(node) => {
                if reader.scope_of(node).is_some() {
                    reader.scopes.pop();
                }
            }
        }
    }
    reader.finish()
}

enum Step<'t> {
    Into(Node<'t>),
    OutOf(Node<'t>),
}

/// The way through a tree, into each node once and out of it again.
struct Steps<'t> {
    cursor: TreeCursor<'t>,
    last: Last,
}

enum Last {
    None,
    Into,
    OutOf,
}

impl<'t> Steps<'t> {
    fn new(tree: &'t Tree) -> Self {
        Self {
            cursor: tree.walk(),
            last: Last::None,
        }
    }
}

impl<'t> Iterator for Steps<'t> {
    type Item = Step<'t>;

    fn next(&mut self) -> Option<Self::Item> {
        let goes_in = match self.last {
            Last::None => true,
            Last::Into => self.cursor.goto_first_child(),
            Last::OutOf if self.cursor.goto_next_sibling() => true,
            Last::OutOf if self.cursor.goto_parent() => false,
            Last::OutOf => return None,
        };
        let node = self.cursor.node();
        Some(if goes_in {
            self.last = Last::Into;
            Step::Into(node)
        } else {
            self.last = Last::OutOf;
            Step::OutOf(node)
        })
    }
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum Scope {
    Function,
    Class,
}

/// What an import at the top level gives the module.
#[derive(Clone, Copy, Eq, PartialEq)]
enum Gives {
    /// Nothing that isn't in `binds`.
    Nothing,
    /// The last part of its name.
    Kept,
    Star,
}

struct Found {
    reference: Reference,
    /// For a call, what is written in it.
    call: Option<Call>,
    module_length: Option<usize>,
    gives: Gives,
}

/// One name of an import statement.
struct Import<'t> {
    /// The name, with its `as`.
    node: Node<'t>,
    name: String,
    /// For a `from … import`, how much of the name is the module's.
    module_length: Option<usize>,
    alias: Option<&'t str>,
}

/// The names a file gives `importlib`, and its function that takes a module's name.
#[derive(Default)]
struct Loaders<'t> {
    modules: Vec<&'t str>,
    functions: Vec<&'t str>,
}

struct Reader<'t, 'g> {
    grammar: &'g Grammar,
    text: &'t str,
    loaders: Loaders<'t>,
    /// The functions and classes the cursor is inside of.
    scopes: Vec<Scope>,
    declarations: Vec<Declaration>,
    references: Vec<Found>,
    unread: Vec<ByteSpan>,
    module: Module,
    /// The value that a name is given, by its node's ID, until the cursor gets there.
    named: Option<(usize, &'t str)>,
    /// The same for what a decorator holds.
    decorator: Option<usize>,
}

impl<'t> Reader<'t, '_> {
    fn visit(&mut self, node: Node<'t>) {
        if node.is_error() || node.is_missing() {
            self.unread.push(span(node));
        }
        let Some(kind) = self.grammar.kind(node) else {
            return;
        };
        match kind {
            Kind::Function => self.define(DeclarationKind::Function, node),
            Kind::Class => self.define(DeclarationKind::Class, node),
            Kind::TypeAlias => self.alias_type(node),
            Kind::Assignment => self.assign(node),
            Kind::Augmented | Kind::For => self.bind_all(self.grammar.child(node, Field::Left)),
            Kind::Named => self.bind_all(self.grammar.child(node, Field::Name)),
            Kind::AsPattern => {
                // The one of a `case` gives its name no field.
                let alias = self.grammar.child(node, Field::Alias);
                self.bind_all(alias.or_else(|| self.children(node).pop()));
            }
            Kind::CasePattern | Kind::KeywordPattern | Kind::SplatPattern => self.capture(node),
            Kind::Global => {
                // A function can bind it at the top level.
                for name in self.children(node) {
                    self.module.binds.push(self.slice(name).to_owned());
                }
            }
            Kind::Import | Kind::ImportFrom | Kind::FutureImport => self.import(node),
            Kind::Call => self.call(node),
            Kind::Decorator => self.decorator = self.first_child(node).map(|it| it.id()),
            _ => {}
        }
    }

    fn scope_of(&self, node: Node<'_>) -> Option<Scope> {
        match self.grammar.kind(node)? {
            Kind::Function => Some(Scope::Function),
            Kind::Class => Some(Scope::Class),
            _ => None,
        }
    }

    fn declare(&mut self, kind: DeclarationKind, name: &str, node: Node<'_>) {
        // The parser makes up an empty name where one is missing.
        if let Ok(name) = Text::try_from(name) {
            self.declarations.push(Declaration {
                name,
                kind,
                span: span(node),
            });
        }
    }

    fn bind(&mut self, name: &str) {
        if self.scopes.is_empty() {
            self.module.binds.push(name.to_owned());
        }
    }

    fn bind_all(&mut self, target: Option<Node<'t>>) {
        for name in target.map_or_else(Vec::new, |target| self.names_in(target)) {
            self.bind(name);
        }
    }

    fn define(&mut self, kind: DeclarationKind, node: Node<'t>) {
        if let Some(name) = self.grammar.child(node, Field::Name) {
            self.declare(kind, self.slice(name), node);
            self.bind(self.slice(name));
        }
    }

    fn alias_type(&mut self, node: Node<'t>) {
        let Some(left) = self.grammar.child(node, Field::Left) else {
            return;
        };
        if self.slice(left).starts_with('(') {
            // The grammar reads `type(a).b = 1` as one of these too.
            let word = node.child(0).unwrap_or(node);
            self.refer(ReferenceKind::Call, self.slice(word), span(word));
            return;
        }
        // `X` in `type X[T] = …` is inside of a type with its parameters.
        let mut name = self.first_child(left);
        if let Some(generic) = name
            && self.grammar.kind(generic) == Some(Kind::GenericType)
        {
            name = self.first_child(generic);
        }
        let Some(name) = name.filter(|it| self.grammar.kind(*it) == Some(Kind::Identifier)) else {
            return;
        };
        if !self.scopes.contains(&Scope::Function) {
            self.declare(DeclarationKind::Type, self.slice(name), node);
        }
        self.bind(self.slice(name));
    }

    fn assign(&mut self, node: Node<'t>) {
        let Some(target) = self.grammar.child(node, Field::Left) else {
            return;
        };
        let value = self.grammar.child(node, Field::Right);
        self.named = value
            .filter(|_| self.grammar.kind(target) == Some(Kind::Identifier))
            .map(|value| (self.plain(value).id(), self.slice(target)));
        let holds_function = value.and_then(|it| self.grammar.kind(it)) == Some(Kind::Lambda);
        // What a function declares for itself is no fact, except for the functions and classes.
        let kind = if holds_function {
            Some(DeclarationKind::Function)
        } else if self.scopes.last() == Some(&Scope::Function) {
            None
        } else {
            Some(DeclarationKind::Value)
        };
        for name in self.names_in(target) {
            if let Some(kind) = kind {
                self.declare(kind, name, node);
            }
            self.bind(name);
        }
    }

    /// The names that a target binds, in order. `a.b` and `a[0]` bind none.
    fn names_in(&self, target: Node<'t>) -> Vec<&'t str> {
        let mut names = Vec::new();
        let mut waiting = vec![target];
        while let Some(node) = waiting.pop() {
            match self.grammar.kind(node) {
                Some(Kind::Identifier) => names.push(self.slice(node)),
                Some(Kind::Names | Kind::Group | Kind::Splat) => {
                    // The last one waiting comes first.
                    waiting.extend(self.children(node).into_iter().rev());
                }
                _ => {}
            }
        }
        names
    }

    /// Binds the names right inside of a part of a `case`. A dotted one is a value to compare with.
    fn capture(&mut self, pattern: Node<'t>) {
        for part in self.children(pattern) {
            if matches!(
                self.grammar.kind(part),
                Some(Kind::Identifier | Kind::DottedName)
            ) {
                self.bind(self.slice(part));
            }
        }
    }

    fn import(&mut self, statement: Node<'t>) {
        for import in self.imports_of(statement) {
            let Some(last) = import
                .name
                .rsplit('.')
                .next()
                .filter(|last| !last.is_empty())
            else {
                continue;
            };
            let is_from = self.grammar.kind(statement) != Some(Kind::Import);
            let gives = if !self.scopes.is_empty() {
                Gives::Nothing
            } else if last == STAR {
                Gives::Star
            } else {
                // `import a.b` binds `a`, and `import a.b as b` the submodule.
                let first = import.name.split('.').next().unwrap_or_default();
                let bound = import.alias.unwrap_or(if is_from { last } else { first });
                if bound == last && import.name.contains('.') {
                    Gives::Kept
                } else {
                    self.module.binds.push(bound.to_owned());
                    Gives::Nothing
                }
            };
            let span = span(import.node);
            self.refer(ReferenceKind::Import, &import.name, span);
            if let Some(found) = self.references.last_mut() {
                found.module_length = import.module_length;
                found.gives = gives;
            }
        }
    }

    /// Each name of an import statement, as `a.b`, `..a.b` or `a.*`.
    fn imports_of(&self, statement: Node<'t>) -> Vec<Import<'t>> {
        let module = match self.grammar.kind(statement) {
            // The grammar makes the module of this one a word.
            Some(Kind::FutureImport) => Some("__future__".to_owned()),
            Some(Kind::ImportFrom) => {
                let module = self.grammar.child(statement, Field::ModuleName);
                Some(module.map_or_else(String::new, |module| self.module_name(module)))
            }
            _ => None,
        };
        let module_node = self.grammar.child(statement, Field::ModuleName);
        let mut imports = Vec::new();
        for node in self.children(statement) {
            if Some(node) == module_node {
                continue;
            }
            let (name, alias) = match self.grammar.kind(node) {
                Some(Kind::Wildcard) => (STAR.to_owned(), None),
                Some(Kind::DottedName) => (self.dotted(node), None),
                Some(Kind::AliasedImport) => {
                    let Some(name) = self.grammar.child(node, Field::Name) else {
                        continue;
                    };
                    let alias = self.grammar.child(node, Field::Alias);
                    (self.dotted(name), alias.map(|alias| self.slice(alias)))
                }
                _ => continue,
            };
            let name = match &module {
                Some(module) if module.is_empty() || module.ends_with('.') => {
                    format!("{module}{name}")
                }
                Some(module) => format!("{module}.{name}"),
                None => name,
            };
            imports.push(Import {
                node,
                name,
                module_length: module.as_ref().map(String::len),
                alias,
            });
        }
        imports
    }

    /// The module of a `from`, with no space: `. . a` is `..a`.
    fn module_name(&self, module: Node<'t>) -> String {
        if self.grammar.kind(module) != Some(Kind::RelativeImport) {
            return self.dotted(module);
        }
        let parts = self.children(module).into_iter();
        let parts = parts.map(|part| match self.grammar.kind(part) {
            Some(Kind::ImportPrefix) => ".".repeat(self.slice(part).matches('.').count()),
            _ => self.dotted(part),
        });
        parts.collect()
    }

    /// A dotted name with no space around its dots.
    fn dotted(&self, name: Node<'t>) -> String {
        let parts = self.children(name).into_iter();
        let parts: Vec<&str> = parts.map(|part| self.slice(part)).collect();
        parts.join(".")
    }

    /// Finds what this file calls `importlib` and `import_module`, wherever it imports them.
    fn find_loaders(&mut self, tree: &'t Tree) {
        for step in Steps::new(tree) {
            let Step::Into(node) = step else { continue };
            if !matches!(
                self.grammar.kind(node),
                Some(Kind::Import | Kind::ImportFrom)
            ) {
                continue;
            }
            for import in self.imports_of(node) {
                match (import.name.split_once('.'), import.alias) {
                    (None, alias) if import.name == LOADER_MODULE => {
                        self.loaders.modules.push(alias.unwrap_or(LOADER_MODULE));
                    }
                    (Some((LOADER_MODULE, LOADER)), alias) if import.module_length.is_some() => {
                        self.loaders.functions.push(alias.unwrap_or(LOADER));
                    }
                    // `import importlib.util` binds `importlib` too.
                    (Some((LOADER_MODULE, _)), None) if import.module_length.is_none() => {
                        self.loaders.modules.push(LOADER_MODULE);
                    }
                    _ => {}
                }
            }
        }
    }

    fn call(&mut self, node: Node<'t>) {
        let mut callee = self.grammar.child(node, Field::Function);
        let mut start = node.start_byte();
        while let Some(around) = callee {
            match self.grammar.kind(around) {
                Some(Kind::Group) => callee = self.first_child(around),
                // The grammar reads `[*f()]` as a call of `*f`.
                Some(Kind::Splat) => {
                    callee = self.first_child(around);
                    start = callee.map_or(start, |callee| callee.start_byte());
                }
                _ => break,
            }
        }
        let Some(callee) = callee else { return };
        let (object, name) = match self.grammar.kind(callee) {
            Some(Kind::Identifier) => (None, callee),
            Some(Kind::Attribute) => {
                let Some(name) = self.grammar.child(callee, Field::Attribute) else {
                    return;
                };
                (self.grammar.child(callee, Field::Object), name)
            }
            Some(Kind::Call) => {
                // What is called is what the inner call gives, as when that one decorates.
                self.decorator = Some(callee.id());
                return;
            }
            _ => return,
        };
        let called = self.slice(name);
        let loads = match object {
            None => called == BUILT_IN_LOADER || self.loaders.functions.contains(&called),
            Some(object) => called == LOADER && self.loaders.modules.contains(&self.slice(object)),
        };
        self.module.calls_globals |= object.is_none() && called == "globals";
        let module = loads.then(|| self.module_argument(node)).flatten();
        if let Some(module) = module {
            self.refer(
                ReferenceKind::Import,
                module,
                to_span(start..node.end_byte()),
            );
        } else {
            self.module.at_run_time += usize::from(loads);
            let before = self.references.len();
            self.refer(ReferenceKind::Call, called, span(name));
            if self.references.len() > before {
                let written = self.written_in(node, object);
                self.references[before].call = Some(written);
            }
        }
    }

    /// What is written in a call. Its reference has no position yet.
    fn written_in(&self, call: Node<'t>, object: Option<Node<'t>>) -> Call {
        let arguments = self.grammar.child(call, Field::Arguments);
        let arguments = arguments.map_or_else(Vec::new, |it| self.children(it));
        let is_spread = |it: &Node<'t>| {
            let kind = self.grammar.kind(*it);
            matches!(kind, Some(Kind::Splat | Kind::DictionarySplat))
        };
        Call {
            reference: 0,
            receiver: object.map(|it| self.value(it, 0)),
            is_whole: !arguments.iter().any(is_spread),
            arguments: arguments
                .into_iter()
                .filter(|it| !is_spread(it))
                .map(|it| self.argument(it))
                .collect(),
            bound_to: self
                .named
                .filter(|(value, _)| *value == call.id())
                .map(|(_, name)| name.to_owned()),
            decorates: self.decorator == Some(call.id()),
            is_bound: false,
        }
    }

    fn argument(&self, node: Node<'t>) -> Argument {
        if self.grammar.kind(node) != Some(Kind::KeywordArgument) {
            return Argument {
                name: None,
                value: self.value(node, 1),
            };
        }
        let name = self.grammar.child(node, Field::Name);
        let value = self.grammar.child(node, Field::Value);
        Argument {
            name: name.map(|name| self.slice(name).to_owned()),
            value: self.value(value.unwrap_or(node), 1),
        }
    }

    /// An expression without the parentheses around it.
    fn plain(&self, node: Node<'t>) -> Node<'t> {
        let mut node = node;
        while self.grammar.kind(node) == Some(Kind::Group)
            && let Some(inside) = self.first_child(node)
        {
            node = inside;
        }
        node
    }

    /// A value as it's written, with what it holds to a depth of `levels`.
    fn value(&self, node: Node<'t>, levels: usize) -> Value {
        let node = self.plain(node);
        match self.grammar.kind(node) {
            Some(Kind::Identifier) => Value::Name(self.slice(node).to_owned()),
            Some(Kind::String) => self.text_of(node),
            Some(Kind::Call) => {
                let callee = self.grammar.child(node, Field::Function);
                let name = callee.and_then(|callee| match self.grammar.kind(callee)? {
                    Kind::Identifier => Some(callee),
                    Kind::Attribute => self.grammar.child(callee, Field::Attribute),
                    _ => None,
                });
                name.map_or(Value::Unknown, |name| {
                    Value::Called(self.slice(name).to_owned())
                })
            }
            Some(Kind::Names) if levels > 0 => {
                let items = self.children(node).into_iter();
                Value::List(items.map(|it| self.value(it, levels - 1)).collect())
            }
            Some(Kind::Dictionary) if levels > 0 => {
                let mut fields = Vec::new();
                let mut is_whole = true;
                for pair in self.children(node) {
                    let key = self.grammar.child(pair, Field::Key);
                    let value = self.grammar.child(pair, Field::Value);
                    let key = key.map(|key| self.value(key, 0));
                    match (&key, value) {
                        (Some(Value::Text(pieces)), Some(value))
                            if let [Piece::Written(key)] = &pieces[..] =>
                        {
                            fields.push((key.clone(), self.value(value, levels - 1)));
                        }
                        _ => is_whole = false,
                    }
                }
                Value::Fields { fields, is_whole }
            }
            _ => Value::Unknown,
        }
    }

    /// The parts of a text, with a gap for each value in an f-string. Bytes are no text.
    fn text_of(&self, node: Node<'t>) -> Value {
        let mut pieces = Vec::new();
        let mut prefix = String::new();
        for part in self.children(node) {
            match self.grammar.kind(part) {
                Some(Kind::StringStart) => prefix = self.slice(part).to_ascii_lowercase(),
                Some(Kind::StringContent) => {
                    let written = self.slice(part);
                    let has_escape = written.contains('\\') && !prefix.contains('r');
                    let has_brace = prefix.contains('f') && written.contains(['{', '}']);
                    if has_escape || has_brace {
                        return Value::Unknown;
                    }
                    pieces.push(Piece::Written(written.to_owned()));
                }
                Some(Kind::Interpolation) => pieces.push(Piece::Unknown),
                Some(Kind::StringEnd) => {}
                _ => return Value::Unknown,
            }
        }
        if prefix.trim_end_matches(['"', '\'']).contains('b') {
            return Value::Unknown;
        }
        Value::Text(pieces)
    }

    /// The module that the first argument of a call names, or nothing when it depends on a value or
    /// on the package it's relative to.
    fn module_argument(&self, call: Node<'t>) -> Option<&'t str> {
        let arguments = self.grammar.child(call, Field::Arguments)?;
        let first = self.first_child(arguments)?;
        if self.grammar.kind(first) != Some(Kind::String) {
            return None;
        }
        let [start, content, end] = self.children(first)[..] else {
            return None;
        };
        let is_plain = self.grammar.kind(start) == Some(Kind::StringStart)
            && self.grammar.kind(content) == Some(Kind::StringContent)
            && self.grammar.kind(end) == Some(Kind::StringEnd)
            && self
                .slice(start)
                .starts_with(['"', '\'', 'r', 'R', 'u', 'U']);
        let name = self.slice(content);
        let is_part = |part: &str| {
            let is_letter = |next: char| next.is_alphanumeric() || "_-".contains(next);
            !part.is_empty() && part.chars().all(is_letter)
        };
        (is_plain && name.split('.').all(is_part)).then_some(name)
    }

    fn refer(&mut self, kind: ReferenceKind, name: &str, span: ByteSpan) {
        if let Ok(name) = Text::try_from(name) {
            self.references.push(Found {
                reference: Reference { name, kind, span },
                call: None,
                module_length: None,
                gives: Gives::Nothing,
            });
        }
    }

    /// Puts everything in the order it starts in, since a call's name can come after the calls in
    /// its callee, and only then gives the references their positions.
    fn finish(mut self) -> Findings {
        self.declarations.sort_by_key(|it| it.span.start);
        self.references.sort_by_key(|it| it.reference.span.start);
        let mut module = self.module;
        module.is_cut = !self.unread.is_empty();
        module.binds.sort_unstable();
        module.binds.dedup();
        let mut references = Vec::with_capacity(self.references.len());
        let mut calls = Vec::new();
        for (position, found) in self.references.into_iter().enumerate() {
            let name = found.reference.name.as_str();
            if let Some(length) = found.module_length {
                module.from.push((position, length));
            }
            match found.gives {
                Gives::Nothing => {}
                Gives::Kept => {
                    let last = name.rsplit('.').next().unwrap_or_default();
                    module.kept.push((last.to_owned(), position));
                }
                Gives::Star => module.stars.push(position),
            }
            calls.extend(found.call.map(|call| Call {
                reference: position,
                ..call
            }));
            references.push(found.reference);
        }
        module.kept.sort_unstable();
        for call in &mut calls {
            let name = references[call.reference].name.as_str();
            call.is_bound = call.receiver.is_none()
                && (module.binds(name) || module.kept_as(name).next().is_some());
        }
        Findings {
            declarations: self.declarations,
            references,
            calls,
            unread: self.unread,
            module,
        }
    }

    fn first_child(&self, node: Node<'t>) -> Option<Node<'t>> {
        node.named_children(&mut node.walk())
            .find(|child| self.grammar.kind(*child) != Some(Kind::Comment))
    }

    /// The named children that are no comment.
    fn children(&self, node: Node<'t>) -> Vec<Node<'t>> {
        node.named_children(&mut node.walk())
            .filter(|child| self.grammar.kind(*child) != Some(Kind::Comment))
            .collect()
    }

    fn slice(&self, node: Node<'_>) -> &'t str {
        &self.text[node.byte_range()]
    }
}

fn span(node: Node<'_>) -> ByteSpan {
    to_span(node.byte_range())
}

fn to_span(range: Range<usize>) -> ByteSpan {
    let offset = |at| u32::try_from(at).expect("the parser refuses a file this large");
    ByteSpan {
        start: offset(range.start),
        end: offset(range.end),
    }
}
