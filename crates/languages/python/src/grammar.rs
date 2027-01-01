//! The grammar, and what the rules need to know of its nodes.

use std::num::NonZeroU16;

use mergemap_parser_tree_sitter::{Language, Node};

/// What a node is to the rules in `facts.rs`, which see no other name of a node.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    AliasedImport,
    AsPattern,
    Assignment,
    Attribute,
    Augmented,
    Call,
    CasePattern,
    Class,
    Comment,
    Decorator,
    /// `{"a": 1}`.
    Dictionary,
    /// `**a`, as an argument or in a dictionary.
    DictionarySplat,
    DottedName,
    For,
    Function,
    FutureImport,
    /// A type with its parameters, like `X[T]`.
    GenericType,
    Global,
    /// An expression in parentheses.
    Group,
    Identifier,
    Import,
    ImportFrom,
    ImportPrefix,
    /// A value inside of a text.
    Interpolation,
    /// `a=1`, as an argument.
    KeywordArgument,
    KeywordPattern,
    Lambda,
    /// `x := 1`.
    Named,
    /// A target that holds others, like `a, b`. Some are expressions to the grammar.
    Names,
    Pair,
    RelativeImport,
    /// `*a`, as an expression.
    Splat,
    SplatPattern,
    String,
    StringContent,
    StringEnd,
    StringStart,
    TypeAlias,
    Wildcard,
}

/// A field the rules read.
#[derive(Clone, Copy, Debug)]
pub enum Field {
    Alias,
    Arguments,
    Attribute,
    Function,
    Key,
    Left,
    ModuleName,
    Name,
    Object,
    Right,
    Value,
}

const KINDS: [(&str, Kind); 47] = [
    ("aliased_import", Kind::AliasedImport),
    ("as_pattern", Kind::AsPattern),
    ("as_pattern_target", Kind::Names),
    ("assignment", Kind::Assignment),
    ("attribute", Kind::Attribute),
    ("augmented_assignment", Kind::Augmented),
    ("call", Kind::Call),
    ("case_pattern", Kind::CasePattern),
    ("class_definition", Kind::Class),
    ("comment", Kind::Comment),
    ("decorator", Kind::Decorator),
    ("dictionary", Kind::Dictionary),
    ("dictionary_splat", Kind::DictionarySplat),
    ("dotted_name", Kind::DottedName),
    ("expression_list", Kind::Names),
    ("for_statement", Kind::For),
    ("function_definition", Kind::Function),
    ("future_import_statement", Kind::FutureImport),
    ("generic_type", Kind::GenericType),
    ("global_statement", Kind::Global),
    ("identifier", Kind::Identifier),
    ("import_from_statement", Kind::ImportFrom),
    ("import_prefix", Kind::ImportPrefix),
    ("import_statement", Kind::Import),
    ("interpolation", Kind::Interpolation),
    ("keyword_argument", Kind::KeywordArgument),
    ("keyword_pattern", Kind::KeywordPattern),
    ("lambda", Kind::Lambda),
    ("list", Kind::Names),
    ("list_pattern", Kind::Names),
    ("list_splat", Kind::Splat),
    ("list_splat_pattern", Kind::Names),
    ("named_expression", Kind::Named),
    ("pair", Kind::Pair),
    ("parenthesized_expression", Kind::Group),
    ("pattern_list", Kind::Names),
    ("relative_import", Kind::RelativeImport),
    ("set", Kind::Names),
    ("splat_pattern", Kind::SplatPattern),
    ("string", Kind::String),
    ("string_content", Kind::StringContent),
    ("string_end", Kind::StringEnd),
    ("string_start", Kind::StringStart),
    ("tuple", Kind::Names),
    ("tuple_pattern", Kind::Names),
    ("type_alias_statement", Kind::TypeAlias),
    ("wildcard_import", Kind::Wildcard),
];

const FIELDS: [(&str, Field); 11] = [
    ("alias", Field::Alias),
    ("arguments", Field::Arguments),
    ("attribute", Field::Attribute),
    ("function", Field::Function),
    ("key", Field::Key),
    ("left", Field::Left),
    ("module_name", Field::ModuleName),
    ("name", Field::Name),
    ("object", Field::Object),
    ("right", Field::Right),
    ("value", Field::Value),
];

/// The grammar, with its numbers for the names above.
pub struct Grammar {
    pub language: Language,
    /// By the grammar's number of the node's kind.
    kinds: Vec<Option<Kind>>,
    /// By `Field`.
    fields: [NonZeroU16; FIELDS.len()],
}

impl Default for Grammar {
    /// Panics when the grammar has no node or field of a name, so an update of the grammar can't
    /// turn a rule off in silence.
    fn default() -> Self {
        let language = Language::from(tree_sitter_python::LANGUAGE);
        let mut kinds = vec![None; language.node_kind_count()];
        for (name, kind) in KINDS {
            let number = language.id_for_node_kind(name, true);
            assert!(number != 0, "the grammar has no node {name:?}");
            kinds[usize::from(number)] = Some(kind);
        }
        let fields = FIELDS.map(|(name, _)| {
            language
                .field_id_for_name(name)
                .unwrap_or_else(|| panic!("the grammar has no field {name:?}"))
        });
        Self {
            language,
            kinds,
            fields,
        }
    }
}

impl Grammar {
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
    fn the_grammar_has_the_nodes_and_fields_the_rules_name() {
        assert!(Grammar::default().kinds.contains(&Some(Kind::Function)));
        for (position, (name, field)) in FIELDS.into_iter().enumerate() {
            assert_eq!(field as usize, position, "{name}");
        }
    }
}
