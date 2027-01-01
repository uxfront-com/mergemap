//! The messages of an index, by the field numbers of `scip.proto`. A field that isn't read here is
//! passed over, so a later version of the format still reads.

use std::{ops::Range, str};

use crate::{
    NotScip,
    wire::{Fields, Value, number},
};

/// The fields of `scip.proto` that are read.
mod field {
    pub const INDEX_DOCUMENTS: u64 = 2;
    pub const DOCUMENT_PATH: u64 = 1;
    pub const DOCUMENT_OCCURRENCES: u64 = 2;
    pub const DOCUMENT_TEXT: u64 = 5;
    pub const DOCUMENT_ENCODING: u64 = 6;
    pub const OCCURRENCE_RANGE: u64 = 1;
    pub const OCCURRENCE_SYMBOL: u64 = 2;
    pub const OCCURRENCE_ROLES: u64 = 3;
    pub const OCCURRENCE_SINGLE_LINE: u64 = 8;
    pub const OCCURRENCE_MULTI_LINE: u64 = 9;
}

/// The bit of `SymbolRole` that says an occurrence defines its symbol.
const DEFINITION: u64 = 1;

/// What one column of a position counts.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Encoding {
    /// The index doesn't say.
    Unset,
    Utf8,
    Utf16,
    Utf32,
}

/// A document's place in the bytes, and its fields other than the occurrences.
#[derive(Clone, Debug)]
pub(crate) struct DocumentHeader {
    place: Range<u32>,
    path: Range<u32>,
    text: Range<u32>,
    pub encoding: Encoding,
}

impl DocumentHeader {
    pub fn path(&self) -> Range<usize> {
        crate::usizes(&self.path)
    }

    pub fn text(&self) -> Range<usize> {
        crate::usizes(&self.text)
    }
}

/// One occurrence of a symbol.
pub(crate) struct OccurrenceRecord {
    pub symbol: Range<u32>,
    pub range: LineRange,
    pub is_definition: bool,
}

impl OccurrenceRecord {
    pub fn symbol(&self) -> Range<usize> {
        crate::usizes(&self.symbol)
    }
}

/// A range as an index writes it: lines and columns from 0, without the end.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(crate) struct LineRange {
    pub start: Position,
    pub end: Position,
}

/// Signed, as in the format, though none below 0 is in any text.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(crate) struct Position {
    pub line: i32,
    pub column: i32,
}

impl LineRange {
    pub fn is_empty(&self) -> bool {
        self.start == self.end
    }

    pub fn is_multiline(&self) -> bool {
        self.start.line != self.end.line
    }

    /// From the 3 or 4 numbers of the format's older form.
    fn of(numbers: &[i32]) -> Result<Self, NotScip> {
        let (line, column, end_line, end_column) = match *numbers {
            [line, column, end] => (line, column, line, end),
            [line, column, end_line, end] => (line, column, end_line, end),
            _ => return Err(NotScip),
        };
        Ok(Self {
            start: Position { line, column },
            end: Position {
                line: end_line,
                column: end_column,
            },
        })
    }
}

/// Every document of the index, in the order they were written.
pub(crate) fn documents(bytes: &[u8]) -> Result<Vec<DocumentHeader>, NotScip> {
    let mut documents = Vec::new();
    for field in Fields::new(bytes, 0..bytes.len()) {
        if let (field::INDEX_DOCUMENTS, value) = field? {
            documents.push(document(bytes, bytes_of(value)?)?);
        }
    }
    Ok(documents)
}

fn document(bytes: &[u8], place: Range<usize>) -> Result<DocumentHeader, NotScip> {
    let mut header = DocumentHeader {
        place: kept(&place)?,
        path: 0..0,
        text: 0..0,
        encoding: Encoding::Unset,
    };
    for field in Fields::new(bytes, place) {
        match field? {
            (field::DOCUMENT_PATH, value) => header.path = text_of(bytes, value)?,
            (field::DOCUMENT_TEXT, value) => header.text = text_of(bytes, value)?,
            (field::DOCUMENT_ENCODING, value) => {
                header.encoding = match number_of(&value)? {
                    1 => Encoding::Utf8,
                    2 => Encoding::Utf16,
                    3 => Encoding::Utf32,
                    _ => Encoding::Unset,
                }
            }
            _ => {}
        }
    }
    Ok(header)
}

/// The occurrences of a document, each read when it's asked for.
pub(crate) fn occurrences(
    bytes: &[u8],
    document: &DocumentHeader,
) -> impl Iterator<Item = Result<OccurrenceRecord, NotScip>> {
    Fields::new(bytes, crate::usizes(&document.place)).filter_map(|field| match field {
        Ok((field::DOCUMENT_OCCURRENCES, value)) => {
            Some(bytes_of(value).and_then(|place| occurrence(bytes, place)))
        }
        Ok(_) => None,
        Err(error) => Some(Err(error)),
    })
}

fn occurrence(bytes: &[u8], place: Range<usize>) -> Result<OccurrenceRecord, NotScip> {
    let mut symbol = 0..0;
    let mut roles = 0;
    let mut typed = None;
    let mut numbers = Numbers::default();
    for field in Fields::new(bytes, place) {
        match field? {
            (field::OCCURRENCE_SYMBOL, value) => symbol = kept(&bytes_of(value)?)?,
            (field::OCCURRENCE_ROLES, value) => roles = number_of(&value)?,
            (field::OCCURRENCE_RANGE, Value::Number(one)) => numbers.push(one)?,
            (field::OCCURRENCE_RANGE, value) => {
                let mut packed = bytes_of(value)?;
                while !packed.is_empty() {
                    numbers.push(number(bytes, &mut packed)?)?;
                }
            }
            (field::OCCURRENCE_SINGLE_LINE, value) => {
                let [line, start, end, _] = typed_numbers(bytes, value)?;
                typed = Some(LineRange::of(&[line, start, end])?);
            }
            (field::OCCURRENCE_MULTI_LINE, value) => {
                typed = Some(LineRange::of(&typed_numbers(bytes, value)?)?);
            }
            _ => {}
        }
    }
    Ok(OccurrenceRecord {
        symbol,
        // The newer form wins when an index has both.
        range: match typed {
            Some(range) => range,
            None => LineRange::of(numbers.as_slice())?,
        },
        is_definition: roles & DEFINITION != 0,
    })
}

/// The numbers of a range, which are 4 at most.
#[derive(Default)]
struct Numbers {
    values: [i32; 4],
    length: usize,
}

impl Numbers {
    fn push(&mut self, value: u64) -> Result<(), NotScip> {
        *self.values.get_mut(self.length).ok_or(NotScip)? = int32(value);
        self.length += 1;
        Ok(())
    }

    fn as_slice(&self) -> &[i32] {
        &self.values[..self.length]
    }
}

/// The fields 1 to 4 of `SingleLineRange` or `MultiLineRange`. One that is 0 isn't written.
fn typed_numbers(bytes: &[u8], value: Value) -> Result<[i32; 4], NotScip> {
    let mut numbers = [0; 4];
    for field in Fields::new(bytes, bytes_of(value)?) {
        let (field, value) = field?;
        if let Some(number) = (1..).zip(&mut numbers).find(|(it, _)| *it == field) {
            *number.1 = int32(number_of(&value)?);
        }
    }
    Ok(numbers)
}

/// The format writes a 32-bit number below 0 as one of 64 bits, and reads only the lower half.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the format drops the upper half"
)]
fn int32(value: u64) -> i32 {
    value as i32
}

fn bytes_of(value: Value) -> Result<Range<usize>, NotScip> {
    match value {
        Value::Bytes(place) => Ok(place),
        _ => Err(NotScip),
    }
}

fn number_of(value: &Value) -> Result<u64, NotScip> {
    match value {
        Value::Number(number) => Ok(*number),
        _ => Err(NotScip),
    }
}

/// The place of a text, once its bytes are known to be UTF-8.
fn text_of(bytes: &[u8], value: Value) -> Result<Range<u32>, NotScip> {
    let place = bytes_of(value)?;
    str::from_utf8(&bytes[place.clone()]).map_err(|_| NotScip)?;
    kept(&place)
}

fn kept(place: &Range<usize>) -> Result<Range<u32>, NotScip> {
    let of = |at| u32::try_from(at).map_err(|_| NotScip);
    Ok(of(place.start)?..of(place.end)?)
}
