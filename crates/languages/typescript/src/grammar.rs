//! The grammars, and what the rules need to know of their nodes.

use std::num::NonZeroU16;

use mergemap_parser_tree_sitter::{Language, Node};

/// What a node is to the rules in `facts.rs`, which see no other name of a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    Ambient,
    Array,
    ArrayPattern,
    AssignmentPattern,
    Binary,
    Call,
    Class,
    ClassBody,
    ClassField,
    Comment,
    Decorator,
    ForIn,
    Function,
    FunctionValue,
    Global,
    /// An expression in parentheses.
    Group,
    Identifier,
    Import,
    ImportClause,
    ImportRequire,
    ImportSpecifier,
    /// The word in `import(…)`.
    ImportWord,
    Member,
    Method,
    /// A method with no body, which is an overload in a class.
    MethodSignature,
    Module,
    NamespaceImport,
    New,
    Object,
    ObjectPattern,
    /// An expression that ends with another one, which nothing closes.
    Open,
    Pair,
    PairPattern,
    PropertyName,
    RestPattern,
    /// `{ name }`, as a value.
    Shorthand,
    /// `...a`, as a value.
    Spread,
    StaticBlock,
    String,
    /// `a["b"]`.
    Subscript,
    Substitution,
    Super,
    Template,
    Type,
    Variable,
    /// An expression around another one, with the same value.
    Wrapper,
}

/// A field the rules read.
#[derive(Clone, Copy, Debug)]
pub enum Field {
    Alias,
    Arguments,
    Constructor,
    Function,
    Index,
    Key,
    Kind,
    Left,
    Name,
    Object,
    Property,
    Source,
    Value,
}

/// The grammars that have a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum In {
    All,
    JavaScript,
    TypeScript,
}

const KINDS: [(&str, Kind, In); 68] = [
    ("abstract_class_declaration", Kind::Class, In::TypeScript),
    ("abstract_method_signature", Kind::Method, In::TypeScript),
    ("ambient_declaration", Kind::Ambient, In::TypeScript),
    ("array", Kind::Array, In::All),
    ("array_pattern", Kind::ArrayPattern, In::All),
    ("arrow_function", Kind::FunctionValue, In::All),
    ("as_expression", Kind::Wrapper, In::TypeScript),
    ("assignment_pattern", Kind::AssignmentPattern, In::All),
    ("assignment_expression", Kind::Open, In::All),
    ("augmented_assignment_expression", Kind::Open, In::All),
    ("await_expression", Kind::Open, In::All),
    ("binary_expression", Kind::Binary, In::All),
    ("call_expression", Kind::Call, In::All),
    ("class_body", Kind::ClassBody, In::All),
    ("class_declaration", Kind::Class, In::All),
    ("class_static_block", Kind::StaticBlock, In::All),
    ("comment", Kind::Comment, In::All),
    ("decorator", Kind::Decorator, In::All),
    ("enum_declaration", Kind::Type, In::TypeScript),
    ("export_statement", Kind::Import, In::All),
    ("field_definition", Kind::ClassField, In::JavaScript),
    ("for_in_statement", Kind::ForIn, In::All),
    ("function_declaration", Kind::Function, In::All),
    ("function_expression", Kind::FunctionValue, In::All),
    ("function_signature", Kind::Function, In::TypeScript),
    ("generator_function", Kind::FunctionValue, In::All),
    ("generator_function_declaration", Kind::Function, In::All),
    ("global", Kind::Global, In::TypeScript),
    ("identifier", Kind::Identifier, In::All),
    ("import", Kind::ImportWord, In::All),
    ("import_clause", Kind::ImportClause, In::All),
    ("import_require_clause", Kind::ImportRequire, In::TypeScript),
    ("import_specifier", Kind::ImportSpecifier, In::All),
    ("import_statement", Kind::Import, In::All),
    ("instantiation_expression", Kind::Wrapper, In::TypeScript),
    ("interface_declaration", Kind::Type, In::TypeScript),
    ("internal_module", Kind::Module, In::TypeScript),
    ("member_expression", Kind::Member, In::All),
    ("method_definition", Kind::Method, In::All),
    ("method_signature", Kind::MethodSignature, In::TypeScript),
    ("module", Kind::Module, In::TypeScript),
    ("namespace_import", Kind::NamespaceImport, In::All),
    ("new_expression", Kind::New, In::All),
    ("non_null_expression", Kind::Wrapper, In::TypeScript),
    ("object", Kind::Object, In::All),
    (
        "object_assignment_pattern",
        Kind::AssignmentPattern,
        In::All,
    ),
    ("object_pattern", Kind::ObjectPattern, In::All),
    ("pair", Kind::Pair, In::All),
    ("pair_pattern", Kind::PairPattern, In::All),
    ("parenthesized_expression", Kind::Group, In::All),
    ("property_identifier", Kind::PropertyName, In::All),
    ("public_field_definition", Kind::ClassField, In::TypeScript),
    ("rest_pattern", Kind::RestPattern, In::All),
    ("satisfies_expression", Kind::Wrapper, In::TypeScript),
    ("shorthand_property_identifier", Kind::Shorthand, In::All),
    (
        "shorthand_property_identifier_pattern",
        Kind::Identifier,
        In::All,
    ),
    ("spread_element", Kind::Spread, In::All),
    ("string", Kind::String, In::All),
    ("subscript_expression", Kind::Subscript, In::All),
    ("super", Kind::Super, In::All),
    ("template_string", Kind::Template, In::All),
    ("template_substitution", Kind::Substitution, In::All),
    ("ternary_expression", Kind::Open, In::All),
    ("type_alias_declaration", Kind::Type, In::TypeScript),
    ("unary_expression", Kind::Open, In::All),
    ("update_expression", Kind::Open, In::All),
    ("variable_declarator", Kind::Variable, In::All),
    ("yield_expression", Kind::Open, In::All),
];

const FIELDS: [(&str, Field); 13] = [
    ("alias", Field::Alias),
    ("arguments", Field::Arguments),
    ("constructor", Field::Constructor),
    ("function", Field::Function),
    ("index", Field::Index),
    ("key", Field::Key),
    ("kind", Field::Kind),
    ("left", Field::Left),
    ("name", Field::Name),
    ("object", Field::Object),
    ("property", Field::Property),
    ("source", Field::Source),
    ("value", Field::Value),
];

/// One grammar, with its numbers for the names above.
pub struct Grammar {
    pub language: Language,
    /// Whether `f<T>(x)` is a call, and no comparison as in JavaScript.
    pub has_types: bool,
    /// By the grammar's number of the node's kind.
    kinds: Vec<Option<Kind>>,
    /// By `Field`.
    fields: [NonZeroU16; FIELDS.len()],
}

impl Grammar {
    pub fn typescript() -> Self {
        let language = tree_sitter_typescript::LANGUAGE_TYPESCRIPT;
        Self::new(language.into(), In::TypeScript)
    }

    pub fn tsx() -> Self {
        Self::new(tree_sitter_typescript::LANGUAGE_TSX.into(), In::TypeScript)
    }

    /// It reads JSX too.
    pub fn javascript() -> Self {
        Self::new(tree_sitter_javascript::LANGUAGE.into(), In::JavaScript)
    }

    /// Panics when the grammar has no node or field of a name, so an update of the grammar can't
    /// turn a rule off in silence.
    fn new(language: Language, dialect: In) -> Self {
        let mut kinds = vec![None; language.node_kind_count()];
        for (name, kind, _) in KINDS
            .iter()
            .filter(|(_, _, of)| [In::All, dialect].contains(of))
        {
            // `import` is a node and also a word inside others. `global` is only a word.
            let number = [true, false]
                .map(|named| language.id_for_node_kind(name, named))
                .into_iter()
                .find(|number| *number != 0)
                .unwrap_or_else(|| panic!("the grammar has no node {name:?}"));
            kinds[usize::from(number)] = Some(*kind);
        }
        let fields = FIELDS.map(|(name, _)| {
            language
                .field_id_for_name(name)
                .unwrap_or_else(|| panic!("the grammar has no field {name:?}"))
        });
        Self {
            language,
            has_types: dialect == In::TypeScript,
            kinds,
            fields,
        }
    }

    pub fn kind(&self, node: Node<'_>) -> Option<Kind> {
        // An error's number is past the end.
        *self.kinds.get(usize::from(node.kind_id()))?
    }

    pub fn child<'t>(&self, node: Node<'t>, field: Field) -> Option<Node<'t>> {
        node.child_by_field_id(self.fields[field as usize].get())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_grammar_has_the_nodes_and_fields_the_rules_name() {
        for grammar in [Grammar::typescript(), Grammar::tsx(), Grammar::javascript()] {
            assert!(grammar.kinds.contains(&Some(Kind::Variable)));
        }
        for (position, (name, field)) in FIELDS.into_iter().enumerate() {
            assert_eq!(field as usize, position, "{name}");
        }
    }
}
