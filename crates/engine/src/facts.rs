//! Splitting one file's facts into lines that fit, since a caller refuses a longer one.

use std::mem;

use mergemap_contracts::{Declaration, Reference, SpannedEdge};
use serde::Serialize;

use crate::request::LINE_LIMIT;

/// The facts of one line.
#[derive(Default)]
pub(crate) struct FactsLine {
    pub declarations: Vec<Declaration>,
    pub references: Vec<Reference>,
    pub edges: Vec<SpannedEdge>,
}

/// One file's facts in the order they came, in as few lines as hold them, and at least one.
pub(crate) struct FactsLines {
    pub lines: Vec<FactsLine>,
    /// Whether a declaration or a reference is longer than a line, and is in none.
    pub lost_fact: bool,
    /// The same for an edge.
    pub lost_edge: bool,
}

/// `empty` is the length of the file's message with no facts in it.
pub(crate) fn split(
    empty: usize,
    declarations: &[Declaration],
    references: &[Reference],
    edges: Vec<SpannedEdge>,
) -> FactsLines {
    let mut packing = Packing {
        empty,
        length: empty,
        line: FactsLine::default(),
        full: Vec::new(),
    };
    let (mut lost_fact, mut lost_edge) = (false, false);
    for declaration in declarations {
        match packing.line_for(declaration) {
            Some(line) => line.declarations.push(declaration.clone()),
            None => lost_fact = true,
        }
    }
    for reference in references {
        match packing.line_for(reference) {
            Some(line) => line.references.push(reference.clone()),
            None => lost_fact = true,
        }
    }
    for edge in edges {
        match packing.line_for(&edge) {
            Some(line) => line.edges.push(edge),
            None => lost_edge = true,
        }
    }
    let mut lines = packing.full;
    lines.push(packing.line);
    FactsLines {
        lines,
        lost_fact,
        lost_edge,
    }
}

struct Packing {
    empty: usize,
    length: usize,
    line: FactsLine,
    full: Vec<FactsLine>,
}

impl Packing {
    /// The line with room for this, or nothing when no line has.
    fn line_for(&mut self, item: &impl Serialize) -> Option<&mut FactsLine> {
        let length = json_length(item) + ",".len();
        if self.empty + length > LINE_LIMIT {
            return None;
        }
        if self.length + length > LINE_LIMIT {
            self.full.push(mem::take(&mut self.line));
            self.length = self.empty;
        }
        self.length += length;
        Some(&mut self.line)
    }
}

/// The bytes of a value as the engine writes it.
pub(crate) fn json_length(value: &impl Serialize) -> usize {
    let json = serde_json::to_vec(value);
    json.expect("a part of a message is always JSON").len()
}
