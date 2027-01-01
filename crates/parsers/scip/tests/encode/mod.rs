//! Writes the messages of an index by hand, for the tests of this crate and of the engine.

/// The values of `PositionEncoding`.
pub const UNSET: u8 = 0;
pub const UTF8: u8 = 1;

pub const DEFINES: u8 = 1;
pub const USES: u8 = 0;

fn varint(mut value: u64) -> Vec<u8> {
    let mut bytes = Vec::new();
    while value > 0x7f {
        bytes.push((value & 0x7f) as u8 | 0x80);
        value >>= 7;
    }
    bytes.push(value as u8);
    bytes
}

pub fn bytes(field: u8, value: impl AsRef<[u8]>) -> Vec<u8> {
    let value = value.as_ref();
    [
        vec![field << 3 | 2],
        varint(value.len() as u64),
        value.to_vec(),
    ]
    .concat()
}

fn packed(numbers: &[i32]) -> Vec<u8> {
    // A number below 0 is written as one of 64 bits.
    let one = |it: &i32| varint(i64::from(*it).cast_unsigned());
    numbers.iter().flat_map(one).collect()
}

pub fn occurrence(range: &[i32], roles: u8, symbol: &str) -> Vec<u8> {
    let fields = [
        bytes(1, packed(range)),
        bytes(2, symbol),
        vec![3 << 3, roles],
    ];
    bytes(2, fields.concat())
}

pub fn document(path: &str, encoding: u8, occurrences: &[Vec<u8>]) -> Vec<u8> {
    let fields = [bytes(1, path), occurrences.concat(), vec![6 << 3, encoding]];
    bytes(2, fields.concat())
}
