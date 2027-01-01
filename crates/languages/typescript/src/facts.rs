//! The rules for what a file declares, imports and calls.
//!
//! They visit every node once with a cursor, and never recurse: a tree can be as deep as its file
//! is long. A Tree-sitter query would leave matches out of a deep file without a word.

use std::{
    collections::{HashMap, HashSet},
    ops::Range,
};

use mergemap_language_core::{
    Argument, ByteSpan, Call, Declaration, DeclarationKind, Names, Piece, Reference, ReferenceKind,
    Text, Value,
};
use mergemap_parser_tree_sitter::{Node, Tree};

use crate::grammar::{Field, Grammar, Kind};

/// What one file's trees gave.
#[derive(Default)]
pub struct Findings {
    pub declarations: Vec<Declaration>,
    pub references: Vec<Reference>,
    pub calls: Vec<Call>,
    pub mentions: Names,
    /// The names that an import or a declaration gives a meaning, wherever it is in the file.
    bound: HashSet<String>,
    /// The places the parser couldn't read.
    pub unread: Vec<ByteSpan>,
    /// How many imports name their module only when they run.
    pub at_run_time: usize,
    /// How many imports have an empty name.
    pub unnamed: usize,
}

impl Findings {
    /// Adds what one tree holds. The text is the whole file's.
    pub fn read(&mut self, grammar: &Grammar, text: &str, tree: &Tree) {
        let first_call = self.calls.len();
        let mut reader = Reader {
            grammar,
            text,
            found: self,
            functions: 0,
            named: None,
            decorator: None,
            written: HashMap::new(),
        };
        let mut cursor = tree.walk();
        loop {
            let node = cursor.node();
            reader.visit(node);
            if cursor.goto_first_child() {
                reader.functions += usize::from(reader.is_function(node));
                continue;
            }
            while !cursor.goto_next_sibling() {
                if !cursor.goto_parent() {
                    reader.keep_mentions(first_call);
                    return;
                }
                reader.functions -= usize::from(reader.is_function(cursor.node()));
            }
        }
    }

    pub fn refer(&mut self, kind: ReferenceKind, name: &str, span: ByteSpan) {
        // The parser makes up an empty name where one is missing, and `import("")` has one.
        match Text::try_from(name) {
            Ok(name) => self.references.push(Reference { name, kind, span }),
            Err(_) => self.unnamed += usize::from(kind == ReferenceKind::Import),
        }
    }

    /// Puts everything in the order it starts in, since a call's name can come after the calls in its
    /// callee, and a component's own gap is found before its scripts are read.
    pub fn sort(&mut self) {
        self.declarations.sort_by_key(|it| it.span.start);
        self.unread.sort_by_key(|span| span.start);
        let mut order: Vec<usize> = (0..self.references.len()).collect();
        order.sort_by_key(|at| self.references[*at].span.start);
        let mut position_of = vec![0; order.len()];
        for (position, at) in order.iter().enumerate() {
            position_of[*at] = position;
        }
        self.references.sort_by_key(|it| it.span.start);
        for call in &mut self.calls {
            call.reference = position_of[call.reference];
            call.is_bound = call.receiver.is_none()
                && self.bound.contains(&*self.references[call.reference].name);
        }
        self.calls.sort_by_key(|call| call.reference);
    }
}

const AWAIT: &str = "await";

struct Reader<'t, 'f> {
    grammar: &'f Grammar,
    text: &'t str,
    found: &'f mut Findings,
    /// How many functions the cursor is inside of. What a function declares for itself is no fact,
    /// except for the functions and classes.
    functions: usize,
    /// The value that a name is given, by its node's ID, until the cursor gets there.
    named: Option<(usize, &'t str)>,
    /// The same for what a decorator holds.
    decorator: Option<usize>,
    /// How often each name is written, but as the name of a method.
    written: HashMap<&'t str, isize>,
}

impl<'t> Reader<'t, '_> {
    fn visit(&mut self, node: Node<'t>) {
        if node.is_error() || node.is_missing() {
            self.found.unread.push(span(node));
        }
        let Some(kind) = self.grammar.kind(node) else {
            return;
        };
        let is_outside = self.functions == 0;
        match kind {
            Kind::Method => {
                self.declare_named(DeclarationKind::Function, node);
                if let Some(name) = self.grammar.child(node, Field::Name) {
                    // The cursor comes to the name later, and counts it once.
                    *self.written.entry(self.slice(name)).or_default() -= 1;
                }
            }
            Kind::Identifier | Kind::Shorthand | Kind::PropertyName => self.write(node),
            Kind::Subscript => {
                let index = self.grammar.child(node, Field::Index);
                if let Some(name) = index.and_then(|index| self.literal(index)) {
                    *self.written.entry(name).or_default() += 1;
                }
            }
            Kind::Function => {
                self.declare_named(DeclarationKind::Function, node);
                self.bind_name(self.grammar.child(node, Field::Name));
            }
            Kind::Class => {
                self.declare_named(DeclarationKind::Class, node);
                self.bind_name(self.grammar.child(node, Field::Name));
            }
            Kind::ImportClause | Kind::NamespaceImport | Kind::ImportRequire => {
                self.bind_name(self.child_of_kind(node, Kind::Identifier));
            }
            Kind::ImportSpecifier => {
                let alias = self.grammar.child(node, Field::Alias);
                self.bind_name(alias.or_else(|| self.grammar.child(node, Field::Name)));
            }
            Kind::Decorator => self.decorator = self.first_child(node).map(|it| it.id()),
            Kind::ClassBody => self.overloads(node),
            Kind::ClassField => {
                // The grammars give its name two fields.
                let name = [Field::Name, Field::Property]
                    .into_iter()
                    .find_map(|field| self.grammar.child(node, field));
                if let Some(name) = name {
                    self.declare(DeclarationKind::Value, self.slice(name), node);
                }
            }
            Kind::Type if is_outside => self.declare_named(DeclarationKind::Type, node),
            Kind::Variable => self.variable(node),
            Kind::ForIn if is_outside && self.grammar.child(node, Field::Kind).is_some() => {
                if let Some(left) = self.grammar.child(node, Field::Left) {
                    self.bind(left, left);
                }
            }
            Kind::Module => {
                if let Some(name) = self.grammar.child(node, Field::Name) {
                    let name = self.literal(name).unwrap_or_else(|| self.slice(name));
                    self.declare(DeclarationKind::Module, name, node);
                }
            }
            Kind::Ambient => {
                if let Some(global) = self.child_of_kind(node, Kind::Global) {
                    self.declare(DeclarationKind::Module, self.slice(global), node);
                }
            }
            Kind::Import => {
                let clause = self.child_of_kind(node, Kind::ImportRequire);
                let source = self.grammar.child(clause.unwrap_or(node), Field::Source);
                if let Some(name) = source.and_then(|source| self.literal(source)) {
                    self.found.refer(ReferenceKind::Import, name, span(node));
                }
            }
            Kind::Call => self.call(node, Field::Function),
            Kind::New => self.call(node, Field::Constructor),
            Kind::Binary => self.comparison(node),
            _ => {}
        }
    }

    fn write(&mut self, name: Node<'t>) {
        *self.written.entry(self.slice(name)).or_default() += 1;
    }

    /// Keeps each name that is written more often than it's called in this tree.
    fn keep_mentions(self, first_call: usize) {
        let mut written = self.written;
        let found = self.found;
        for call in &found.calls[first_call..] {
            if let Some(count) = written.get_mut(found.references[call.reference].name.as_str()) {
                *count -= 1;
            }
        }
        let names = written.into_iter().filter(|(_, count)| *count > 0);
        found.mentions.extend(names.map(|(name, _)| name));
    }

    fn is_function(&self, node: Node<'_>) -> bool {
        matches!(
            self.grammar.kind(node),
            Some(Kind::Function | Kind::FunctionValue | Kind::Method | Kind::StaticBlock)
        )
    }

    fn declare(&mut self, kind: DeclarationKind, name: &str, node: Node<'_>) {
        if let Ok(name) = Text::try_from(name) {
            self.found.declarations.push(Declaration {
                name,
                kind,
                span: span(node),
            });
        }
    }

    fn declare_named(&mut self, kind: DeclarationKind, node: Node<'t>) {
        if let Some(name) = self.grammar.child(node, Field::Name) {
            self.declare(kind, self.slice(name), node);
        }
    }

    /// The methods with no body. An interface has them too, and its members are no facts.
    fn overloads(&mut self, body: Node<'t>) {
        for member in body.named_children(&mut body.walk()) {
            if self.grammar.kind(member) == Some(Kind::MethodSignature) {
                self.declare_named(DeclarationKind::Function, member);
            }
        }
    }

    fn variable(&mut self, node: Node<'t>) {
        let Some(name) = self.grammar.child(node, Field::Name) else {
            return;
        };
        let value = self.grammar.child(node, Field::Value);
        for name in self.names_in(name) {
            self.bind_name(Some(name));
        }
        self.named = value
            .filter(|_| self.grammar.kind(name) == Some(Kind::Identifier))
            .map(|value| (self.plain(value).id(), self.slice(name)));
        let holds_function =
            value.and_then(|value| self.grammar.kind(value)) == Some(Kind::FunctionValue);
        if holds_function && self.grammar.kind(name) == Some(Kind::Identifier) {
            self.declare(DeclarationKind::Function, self.slice(name), node);
        } else if self.functions == 0 {
            self.bind(name, node);
        }
    }

    /// Declares each name a pattern binds, with the span of the whole declaration.
    fn bind(&mut self, pattern: Node<'t>, declaration: Node<'t>) {
        for name in self.names_in(pattern) {
            self.declare(DeclarationKind::Value, self.slice(name), declaration);
        }
    }

    /// Each name a pattern binds, in order.
    fn names_in(&self, pattern: Node<'t>) -> Vec<Node<'t>> {
        let mut names = Vec::new();
        let mut waiting = vec![pattern];
        while let Some(node) = waiting.pop() {
            match self.grammar.kind(node) {
                Some(Kind::Identifier) => names.push(node),
                Some(Kind::PairPattern) => waiting.extend(self.grammar.child(node, Field::Value)),
                Some(Kind::AssignmentPattern) => {
                    waiting.extend(self.grammar.child(node, Field::Left));
                }
                Some(Kind::ObjectPattern | Kind::ArrayPattern | Kind::RestPattern) => {
                    let start = waiting.len();
                    waiting.extend(node.named_children(&mut node.walk()));
                    // The last one waiting comes first.
                    waiting[start..].reverse();
                }
                _ => {}
            }
        }
        names
    }

    fn bind_name(&mut self, name: Option<Node<'t>>) {
        if let Some(name) = name {
            self.found.bound.insert(self.slice(name).to_owned());
        }
    }

    fn call(&mut self, node: Node<'t>, callee: Field) {
        if let Some(callee) = self.grammar.child(node, callee) {
            self.refer_to(Some(node), callee, |reader| {
                let arguments = reader.grammar.child(node, Field::Arguments)?;
                let first = reader.first_child(arguments)?;
                Some((reader.literal(first)?, node.end_byte()))
            });
        }
    }

    /// The TypeScript grammar reads some calls with type arguments as comparisons, and says nothing
    /// of an error: ``f<T>`x` `` is `f < T`, compared with the template.
    fn comparison(&mut self, node: Node<'t>) {
        let Some(left) = self.grammar.child(node, Field::Left) else {
            return;
        };
        if let Some(arguments) = after_type_arguments(self.text, left.end_byte())
            && self.grammar.has_types
        {
            self.refer_to(None, left, |reader| quoted_argument(reader.text, arguments));
        }
    }

    /// Adds what a callee names. `argument` gives the text of the only argument that matters, one
    /// that names a module, and the end of the call. `call` is nothing when the grammar sees none.
    fn refer_to(
        &mut self,
        call: Option<Node<'t>>,
        callee: Node<'t>,
        argument: impl FnOnce(&Self) -> Option<(&'t str, usize)>,
    ) {
        let Some((start, callee)) = self.unwrapped(callee) else {
            return;
        };
        let name = match self.grammar.kind(callee) {
            // The JavaScript grammar reads `await (…)` as a call when more follows it.
            Some(Kind::Identifier) if self.slice(callee) == AWAIT => None,
            Some(Kind::Identifier | Kind::ImportWord | Kind::Super) => Some(callee),
            Some(Kind::Member) => self.grammar.child(callee, Field::Property),
            _ => None,
        };
        let Some(name) = name else { return };
        let called = self.slice(name);
        let loads = match self.grammar.kind(callee) {
            Some(Kind::ImportWord) => true,
            Some(Kind::Identifier) => called == "require",
            _ => false,
        };
        if let Some((module, end)) = loads.then(|| argument(self)).flatten() {
            let span = to_span(start..end);
            self.found.refer(ReferenceKind::Import, module, span);
        } else {
            self.found.at_run_time += usize::from(loads);
            let reference = self.found.references.len();
            self.found.refer(ReferenceKind::Call, called, span(name));
            if self.found.references.len() > reference {
                let receiver = self.grammar.child(callee, Field::Object);
                let receiver = receiver.map(|it| self.value(it, 0));
                let written = self.written_in(call, reference, receiver);
                self.found.calls.push(written);
            }
        }
    }

    /// What is written in a call of a reference.
    fn written_in(
        &self,
        call: Option<Node<'t>>,
        reference: usize,
        receiver: Option<Value>,
    ) -> Call {
        let arguments = call.and_then(|call| self.grammar.child(call, Field::Arguments));
        // A tagged template is a call to the grammar, and `new A` has no list.
        let has_list = arguments.is_some_and(|it| self.slice(it).starts_with('('));
        let arguments = arguments.filter(|_| has_list);
        let arguments = arguments.map_or_else(Vec::new, |it| self.children(it));
        let is_new = call.is_some_and(|it| self.grammar.kind(it) == Some(Kind::New));
        let id = call.map(|call| call.id());
        Call {
            reference,
            receiver,
            is_whole: (has_list || is_new)
                && !arguments
                    .iter()
                    .any(|it| self.grammar.kind(*it) == Some(Kind::Spread)),
            arguments: arguments
                .into_iter()
                .map(|it| Argument {
                    name: None,
                    value: self.value(it, 1),
                })
                .collect(),
            bound_to: self
                .named
                .filter(|(value, _)| Some(*value) == id)
                .map(|(_, name)| name.to_owned()),
            decorates: id.is_some() && self.decorator == id,
            is_bound: false,
        }
    }

    /// An expression without what is around it and keeps its value.
    fn plain(&self, node: Node<'t>) -> Node<'t> {
        let mut node = node;
        while let Some(Kind::Wrapper | Kind::Group) = self.grammar.kind(node)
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
            Some(Kind::Identifier | Kind::Shorthand) => Value::Name(self.slice(node).to_owned()),
            Some(Kind::String | Kind::Template) => self.text_of(node),
            Some(kind @ (Kind::Call | Kind::New)) => {
                let callee = match kind {
                    Kind::New => Field::Constructor,
                    _ => Field::Function,
                };
                let callee = self.grammar.child(node, callee).map(|it| self.plain(it));
                let name = callee.and_then(|callee| match self.grammar.kind(callee)? {
                    Kind::Identifier => Some(callee),
                    Kind::Member => self.grammar.child(callee, Field::Property),
                    _ => None,
                });
                name.map_or(Value::Unknown, |name| {
                    Value::Called(self.slice(name).to_owned())
                })
            }
            Some(Kind::Array) if levels > 0 => {
                let items = self.children(node).into_iter();
                Value::List(items.map(|it| self.value(it, levels - 1)).collect())
            }
            Some(Kind::Object) if levels > 0 => self.fields_of(node, levels),
            _ => Value::Unknown,
        }
    }

    fn fields_of(&self, object: Node<'t>, levels: usize) -> Value {
        let mut fields = Vec::new();
        let mut is_whole = true;
        for member in self.children(object) {
            let field = match self.grammar.kind(member) {
                Some(Kind::Shorthand) => Some((self.slice(member), member)),
                Some(Kind::Pair) => self.grammar.child(member, Field::Key).and_then(|key| {
                    let name = match self.grammar.kind(key) {
                        Some(Kind::PropertyName) => Some(self.slice(key)),
                        _ => self.literal(key),
                    };
                    name.zip(self.grammar.child(member, Field::Value))
                }),
                _ => None,
            };
            match field {
                Some((name, value)) => {
                    fields.push((name.to_owned(), self.value(value, levels - 1)));
                }
                None => is_whole = false,
            }
        }
        Value::Fields { fields, is_whole }
    }

    /// The parts of a text: what is between its quotes, with a gap for each `${…}`.
    fn text_of(&self, node: Node<'t>) -> Value {
        let mut pieces = Vec::new();
        let mut start = node.start_byte() + 1;
        let end = node.end_byte().saturating_sub(1).max(start);
        let substitutions = node
            .children(&mut node.walk())
            .filter(|it| self.grammar.kind(*it) == Some(Kind::Substitution))
            .map(|it| (it.start_byte(), Some(it.end_byte())))
            .collect::<Vec<_>>();
        for (until, next) in substitutions.into_iter().chain([(end, None)]) {
            let Some(written) = self.text.get(start..until) else {
                return Value::Unknown;
            };
            if written.contains('\\') {
                return Value::Unknown;
            }
            if !written.is_empty() {
                pieces.push(Piece::Written(written.to_owned()));
            }
            if let Some(next) = next {
                pieces.push(Piece::Unknown);
                start = next;
            }
        }
        Value::Text(pieces)
    }

    /// The expression that a callee is once nothing is around it, and where the callee starts.
    ///
    /// Before type arguments, the grammar takes what is open on the left into the callee:
    /// `await f<T>()` is a call of `await f`, and `a + f<T>()` one of `a + f`. In parentheses that
    /// is the callee's own, and what it gives has no name.
    fn unwrapped(&self, callee: Node<'t>) -> Option<(usize, Node<'t>)> {
        let mut start = callee.start_byte();
        let mut node = callee;
        let mut is_grouped = false;
        loop {
            let kind = self.grammar.kind(node);
            let is_open = matches!(kind, Some(Kind::Open | Kind::Binary | Kind::FunctionValue));
            if kind == Some(Kind::Wrapper) {
                node = self.first_child(node)?;
            } else if kind == Some(Kind::Group) {
                is_grouped = true;
                node = self.first_child(node)?;
            } else if is_open && !is_grouped {
                node = self.children(node).pop()?;
                start = node.start_byte();
            } else if kind == Some(Kind::Call) && !is_grouped && self.is_await(node) {
                is_grouped = true;
                let group = self.grammar.child(node, Field::Arguments)?;
                start = group.start_byte();
                // More than one is a sequence, which has no name.
                let [only] = self.children(group)[..] else {
                    return None;
                };
                node = only;
            } else {
                // For the same reason, `(await (a).b)` can be a member here.
                let has_name = !(is_grouped && self.starts_with_await(node));
                return has_name.then_some((start, node));
            }
        }
    }

    /// Whether a call is `await (…)`, as the JavaScript grammar reads it.
    fn is_await(&self, call: Node<'t>) -> bool {
        self.grammar
            .child(call, Field::Function)
            .is_some_and(|callee| self.slice(callee) == AWAIT)
    }

    fn starts_with_await(&self, node: Node<'t>) -> bool {
        let is_part_of_a_name = |next: char| next.is_alphanumeric() || "_$".contains(next);
        self.slice(node)
            .strip_prefix(AWAIT)
            .is_some_and(|rest| !rest.starts_with(is_part_of_a_name))
    }

    /// The text between the quotes, as written, or nothing when it depends on a value.
    fn literal(&self, node: Node<'t>) -> Option<&'t str> {
        let is_literal = match self.grammar.kind(node)? {
            Kind::String => true,
            Kind::Template => self.child_of_kind(node, Kind::Substitution).is_none(),
            _ => false,
        };
        let text = self.slice(node);
        let quote = text.chars().next().filter(|_| is_literal)?;
        text.strip_prefix(quote)?.strip_suffix(quote)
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

    fn child_of_kind(&self, node: Node<'t>, kind: Kind) -> Option<Node<'t>> {
        node.children(&mut node.walk())
            .find(|child| self.grammar.kind(*child) == Some(kind))
    }

    fn slice(&self, node: Node<'_>) -> &'t str {
        &self.text[node.byte_range()]
    }
}

fn span(node: Node<'_>) -> ByteSpan {
    to_span(node.byte_range())
}

pub fn to_span(range: Range<usize>) -> ByteSpan {
    let offset = |at| u32::try_from(at).expect("the parser refuses a file this large");
    ByteSpan {
        start: offset(range.start),
        end: offset(range.end),
    }
}

/// Where the arguments or the template start, when what follows a callee is type arguments and one of
/// them, as TypeScript's own parser reads it.
fn after_type_arguments(text: &str, callee_end: usize) -> Option<usize> {
    /// More than any type arguments take, so a file of `<` alone can't keep this busy.
    const FARTHEST: usize = 4096;
    let arguments = text[callee_end..].trim_start();
    if !arguments.starts_with('<') || arguments.starts_with("<<") {
        return None;
    }
    let mut depth = 0;
    let mut before = ' ';
    let mut quote = None;
    for (at, next) in arguments.char_indices().take(FARTHEST) {
        if quote.is_some() {
            quote = quote.filter(|open| *open != next);
            continue;
        }
        match next {
            '"' | '\'' | '`' => quote = Some(next),
            '<' | '(' | '[' | '{' => depth += 1,
            // The arrow of a function's type.
            '>' if before == '=' => {}
            '>' | ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    let after = arguments[at + 1..].trim_start();
                    let is_call = next == '>' && after.starts_with(['(', '`']);
                    return is_call.then_some(text.len() - after.len());
                }
            }
            // No type has these, or only inside of braces.
            '+' | '-' | '*' | '/' | '%' | '^' | '!' => return None,
            ';' | '?' if depth == 1 => return None,
            '&' | '|' if before == next => return None,
            _ if before == '=' => return None,
            _ => {}
        }
        before = next;
    }
    None
}

/// The text of a call's only argument when it's a literal, and the end of the call.
fn quoted_argument(text: &str, arguments: usize) -> Option<(&str, usize)> {
    let inside = text[arguments..].strip_prefix('(')?.trim_start();
    let quote = inside.chars().next().filter(|it| "\"'`".contains(*it))?;
    let (literal, after) = inside[1..].split_once(quote)?;
    let after = after.trim_start().strip_prefix(')')?;
    let is_plain = !literal.contains(['\\', '\n']) && !literal.contains("${");
    is_plain.then_some((literal, text.len() - after.len()))
}
