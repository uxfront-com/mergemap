//! The rules for what a file declares, imports and calls.
//!
//! They visit every node once with a cursor, and never recurse: a tree can be as deep as its file
//! is long. A Tree-sitter query would leave matches out of a deep file without a word.

use std::{cmp::Reverse, ops::Range};

use mergemap_language_core::{
    ByteSpan, Declaration, DeclarationKind, Reference, ReferenceKind, Text,
};
use mergemap_parser_tree_sitter::{Node, Tree};

use crate::grammar::{Field, Grammar, Kind};

/// What one file's trees gave.
#[derive(Default)]
pub struct Findings {
    pub declarations: Vec<Declaration>,
    pub references: Vec<Reference>,
    /// The places the parser couldn't read.
    pub unread: Vec<ByteSpan>,
}

impl Findings {
    /// Adds what one tree holds. The text is the whole file's.
    pub fn read(&mut self, grammar: &Grammar, text: &str, tree: &Tree) {
        let mut reader = Reader {
            grammar,
            text,
            found: self,
            functions: 0,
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
                    return;
                }
                reader.functions -= usize::from(reader.is_function(cursor.node()));
            }
        }
    }

    pub fn refer(&mut self, kind: ReferenceKind, name: &str, span: ByteSpan) {
        // The parser makes up an empty name where one is missing, and `import("")` has one.
        if let Ok(name) = Text::try_from(name) {
            self.references.push(Reference { name, kind, span });
        }
    }

    /// Puts everything in the order of its place in the file, and what holds another before it.
    pub fn sort(&mut self) {
        // A span's own order compares the ends first.
        let place = |span: ByteSpan| (span.start, Reverse(span.end));
        self.declarations.sort_by_key(|it| place(it.span));
        self.references.sort_by_key(|it| place(it.span));
        self.unread.sort_by_key(|span| place(*span));
    }
}

struct Reader<'t, 'f> {
    grammar: &'f Grammar,
    text: &'t str,
    found: &'f mut Findings,
    /// How many functions the cursor is inside of. What a function declares for itself is no fact,
    /// except for the functions and classes.
    functions: usize,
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
            Kind::Function | Kind::Method => self.declare_named(DeclarationKind::Function, node),
            Kind::Class => self.declare_named(DeclarationKind::Class, node),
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
            _ => {}
        }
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
        let mut waiting = vec![pattern];
        while let Some(node) = waiting.pop() {
            match self.grammar.kind(node) {
                Some(Kind::Identifier) => {
                    self.declare(DeclarationKind::Value, self.slice(node), declaration);
                }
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
    }

    fn call(&mut self, node: Node<'t>, callee: Field) {
        let mut callee = self.grammar.child(node, callee);
        while let Some(wrapper) = callee
            && self.grammar.kind(wrapper) == Some(Kind::Wrapper)
        {
            callee = self.first_child(wrapper);
        }
        let Some(callee) = callee else { return };
        let name = match self.grammar.kind(callee) {
            Some(Kind::Identifier | Kind::ImportWord | Kind::Super) => Some(callee),
            Some(Kind::Member) => self.grammar.child(callee, Field::Property),
            _ => None,
        };
        let Some(name) = name else { return };
        if let Some(module) = self.loaded_module(node, callee) {
            self.found.refer(ReferenceKind::Import, module, span(node));
        } else {
            let called = self.slice(name);
            self.found.refer(ReferenceKind::Call, called, span(name));
        }
    }

    /// The module that `import("x")` or `require("x")` loads, when its text says which.
    fn loaded_module(&self, call: Node<'t>, callee: Node<'t>) -> Option<&'t str> {
        let loads = match self.grammar.kind(callee)? {
            Kind::ImportWord => true,
            Kind::Identifier => self.slice(callee) == "require",
            _ => false,
        };
        let arguments = self.grammar.child(call, Field::Arguments);
        self.literal(self.first_child(arguments.filter(|_| loads)?)?)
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
