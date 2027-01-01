//! From the lines and columns of an index to the bytes of a text.

use std::ops::Range;

use crate::message::{Encoding, LineRange, Position};

/// What a text starts with when it has a byte order mark. An indexer may count it or not.
const BYTE_ORDER_MARK: char = '\u{feff}';

/// The lines of one text, for the positions of one encoding.
pub(crate) struct Lines {
    encoding: Encoding,
    length: u32,
    /// The first byte of each line. Only a line feed ends one.
    starts: Vec<u32>,
    /// Every character of more than one byte.
    wide: Vec<Wide>,
    has_mark: bool,
    /// The first line that some indexers split and others don't. From there on, they number the
    /// lines differently.
    first_split: Option<usize>,
}

/// A character of more than one byte.
struct Wide {
    start: u32,
    end: u32,
    /// How many more bytes than columns the text has up to the character's end.
    surplus: u32,
}

/// Where a range is.
pub(crate) enum Place {
    At(Range<u32>),
    /// It can't be told, since indexers count this part of a text in different ways.
    Uncounted,
    /// Not in the text, or inside a character.
    Outside,
}

impl Lines {
    /// Nothing for a text with more bytes than a span can count.
    pub fn new(text: &str, encoding: Encoding) -> Option<Self> {
        let mut lines = Self {
            encoding,
            length: u32::try_from(text.len()).ok()?,
            starts: vec![0],
            wide: Vec::new(),
            has_mark: text.starts_with(BYTE_ORDER_MARK),
            first_split: None,
        };
        let mut surplus = 0;
        let mut characters = (0..lines.length).zip(text.bytes()).peekable();
        while let Some((at, byte)) = characters.next() {
            match byte {
                b'\n' => lines.starts.push(at + 1),
                b'\r' if characters.peek().is_none_or(|(_, next)| *next != b'\n') => {
                    lines.split_here();
                }
                // The first byte of a character of several. The rest of them are passed over.
                0xc0.. => {
                    let character = text[at as usize..].chars().next()?;
                    if matches!(character, '\u{2028}' | '\u{2029}') {
                        lines.split_here();
                    }
                    let bytes = u32::try_from(character.len_utf8()).ok()?;
                    surplus += match encoding {
                        // Every column before such a character is a byte, in any encoding.
                        Encoding::Unset | Encoding::Utf8 => 0,
                        Encoding::Utf16 => bytes - u32::try_from(character.len_utf16()).ok()?,
                        Encoding::Utf32 => bytes - 1,
                    };
                    lines.wide.push(Wide {
                        start: at,
                        end: at + bytes,
                        surplus,
                    });
                }
                _ => {}
            }
        }
        Some(lines)
    }

    pub fn encoding(&self) -> Encoding {
        self.encoding
    }

    fn split_here(&mut self) {
        self.first_split.get_or_insert(self.starts.len() - 1);
    }

    pub fn place(&self, range: &LineRange) -> Place {
        let ends = [range.start, range.end];
        if ends.iter().any(|at| self.is_uncounted(*at)) {
            return Place::Uncounted;
        }
        match ends.map(|at| self.byte_at(at)) {
            [Some(start), Some(end)] if start <= end => Place::At(start..end),
            _ => Place::Outside,
        }
    }

    /// Where no position can be told, in order and apart.
    pub fn uncounted(&self) -> Vec<Range<u32>> {
        let mut places: Vec<Range<u32>> = Vec::new();
        let mut add = |place: Range<u32>| match places.last_mut() {
            Some(last) if place.start <= last.end => last.end = last.end.max(place.end),
            _ => places.push(place),
        };
        if self.has_mark {
            add(0..self.end_of(0));
        }
        let split = self.first_split.map(|line| self.starts[line]);
        if self.encoding == Encoding::Unset {
            let mut line = 0;
            for wide in &self.wide {
                if split.is_some_and(|split| wide.start >= split) {
                    break;
                }
                line += self.starts[line..].partition_point(|start| *start <= wide.start) - 1;
                add(wide.start..self.end_of(line));
            }
        }
        if let Some(split) = split {
            add(split..self.length);
        }
        places
    }

    fn is_uncounted(&self, Position { line, column }: Position) -> bool {
        let (Ok(line), Ok(column)) = (usize::try_from(line), u32::try_from(column)) else {
            return false;
        };
        if (line == 0 && self.has_mark) || self.first_split.is_some_and(|split| line >= split) {
            return true;
        }
        self.encoding == Encoding::Unset
            && self.starts.get(line).is_some_and(|start| {
                let first = self.wide_in(line).first();
                first.is_some_and(|wide| column > wide.start - start)
            })
    }

    /// The byte at a position, or nothing when the text has no such character start.
    fn byte_at(&self, Position { line, column }: Position) -> Option<u32> {
        let line = usize::try_from(line).ok()?;
        let column = u32::try_from(column).ok()?;
        let start = *self.starts.get(line)?;
        let wide = self.wide_in(line);
        let earlier = self.wide[..self.wide_before(start)].last();
        let earlier = earlier.map_or(0, |it| it.surplus);
        let column_after = |it: &Wide| it.end - start - (it.surplus - earlier);
        let passed = wide.partition_point(|it| column_after(it) <= column);
        let surplus = match passed.checked_sub(1) {
            Some(last) => wide[last].surplus - earlier,
            None => 0,
        };
        let at = start.checked_add(column)?.checked_add(surplus)?;
        let is_inside = wide.get(passed).is_some_and(|next| at > next.start);
        (!is_inside && at <= self.end_of(line)).then_some(at)
    }

    /// The characters of several bytes in a line.
    fn wide_in(&self, line: usize) -> &[Wide] {
        &self.wide[self.wide_before(self.starts[line])..self.wide_before(self.end_of(line))]
    }

    fn wide_before(&self, at: u32) -> usize {
        self.wide.partition_point(|wide| wide.start < at)
    }

    /// Where a line ends, before its line feed.
    fn end_of(&self, line: usize) -> u32 {
        let next = self.starts.get(line + 1);
        next.map_or(self.length, |next| next - 1)
    }
}
