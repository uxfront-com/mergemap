//! The parts of Protocol Buffers' wire format that an index uses. It gives places in the bytes, and
//! copies nothing.

use std::ops::Range;

use crate::NotScip;

/// One field's value.
pub(crate) enum Value {
    Number(u64),
    /// A text, a message or several packed numbers, by its place in the bytes.
    Bytes(Range<usize>),
    /// A number of 4 or 8 bytes, which no field that is read here has.
    Fixed,
}

/// The fields of the message at a place, in the order they were written.
pub(crate) struct Fields<'b> {
    bytes: &'b [u8],
    rest: Range<usize>,
}

impl<'b> Fields<'b> {
    pub fn new(bytes: &'b [u8], place: Range<usize>) -> Self {
        Self { bytes, rest: place }
    }

    fn field(&mut self) -> Result<(u64, Value), NotScip> {
        let tag = number(self.bytes, &mut self.rest)?;
        let value = match tag & 7 {
            0 => Value::Number(number(self.bytes, &mut self.rest)?),
            1 => {
                self.take(8)?;
                Value::Fixed
            }
            2 => {
                let length = number(self.bytes, &mut self.rest)?;
                Value::Bytes(self.take(length)?)
            }
            5 => {
                self.take(4)?;
                Value::Fixed
            }
            _ => return Err(NotScip),
        };
        match tag >> 3 {
            0 => Err(NotScip),
            field => Ok((field, value)),
        }
    }

    fn take(&mut self, length: u64) -> Result<Range<usize>, NotScip> {
        let length = usize::try_from(length).map_err(|_| NotScip)?;
        if length > self.rest.len() {
            return Err(NotScip);
        }
        let start = self.rest.start;
        self.rest.start += length;
        Ok(start..self.rest.start)
    }
}

impl Iterator for Fields<'_> {
    type Item = Result<(u64, Value), NotScip>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.rest.is_empty() {
            return None;
        }
        let field = self.field();
        if field.is_err() {
            // Nothing after it can be told apart.
            self.rest.start = self.rest.end;
        }
        Some(field)
    }
}

/// Takes one number of 7 bits to a byte from the start of a place.
pub(crate) fn number(bytes: &[u8], rest: &mut Range<usize>) -> Result<u64, NotScip> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let at = rest.next().ok_or(NotScip)?;
        value |= u64::from(bytes[at] & 0x7f) << shift;
        if bytes[at] & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err(NotScip)
}
