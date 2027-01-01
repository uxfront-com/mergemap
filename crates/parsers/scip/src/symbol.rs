//! What a symbol's text says, by the grammar in `scip.proto`.

/// Whether only its own document uses the symbol.
pub(crate) fn is_local(symbol: &str) -> bool {
    symbol.starts_with("local ")
}

/// The name that a symbol's definition covers, or nothing where the symbol alone doesn't say.
///
/// Only a type, a term and a method are read: `Bed#`, `bed.` and `sow().`. An indexer gives other
/// endings to names of its own making, like the `bed0:` of an object's key, and puts any name that
/// isn't a plain one between backticks.
pub(crate) fn plain_name(symbol: &str) -> Option<&str> {
    let named = symbol.strip_suffix('#').or_else(|| {
        let term = symbol.strip_suffix('.')?;
        let Some(method) = term.strip_suffix(')') else {
            return Some(term);
        };
        // What tells two methods of one name apart is inside.
        let (name, inside) = method.rsplit_once('(')?;
        inside.chars().all(is_plain).then_some(name)
    })?;
    let before = named.trim_end_matches(is_plain);
    let name = &named[before.len()..];
    // What comes before a name ends the part before it. Anything else is no plain name.
    let is_whole = before.ends_with(['/', '#', '.', ':', '!', ']', ')', ' ']);
    (!name.is_empty() && is_whole).then_some(name)
}

/// Whether the grammar takes a character in a name without backticks.
fn is_plain(character: char) -> bool {
    character.is_ascii_alphanumeric() || matches!(character, '_' | '+' | '-' | '$')
}
