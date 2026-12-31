//! Parsing with Tree-sitter, within limits that hold whatever the source is. It names no language:
//! a language adapter hands it a grammar.
//!
//! Tree-sitter is C. A stack it overflows ends the whole process, and a short text can keep it busy
//! for minutes or take gigabytes, so every parse has a stack, a size, a time and a memory of its own.

mod memory;

use std::{
    fmt, io,
    ops::{ControlFlow, Range},
    sync::Arc,
    time::{Duration, Instant},
};

use memory::{Allowance, Stop, within};

use tree_sitter::{ParseOptions, Parser, Point};

pub use tree_sitter::{Language, Node, Tree, TreeCursor};

/// The most one source can take.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// The bytes of the source.
    pub size: usize,
    /// How long all the parses of the source can take together. A parse looks at the clock only now
    /// and then, so it can end a little later.
    pub time: Duration,
    /// The bytes Tree-sitter can hold for one parse.
    pub memory: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            size: 2 * MIB,
            time: Duration::from_secs(5),
            memory: 256 * MIB,
        }
    }
}

const MIB: usize = 1024 * 1024;

/// The stack of a parse, before its source counts.
const BASE_STACK: usize = MIB;

/// The stack each byte of source adds. Tree-sitter frees some of what it holds by recursion, whose
/// depth grows with the source. The worst source found takes under 53 bytes for each of its own.
const STACK_PER_BYTE: usize = 128;

/// Why a source has no tree.
#[derive(Debug)]
pub enum ParseError {
    TooLarge {
        limit: usize,
    },
    TooSlow {
        limit: Duration,
    },
    TooMuchMemory {
        limit: usize,
    },
    /// The system gave no thread to parse on.
    NoThread(io::ErrorKind),
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge { limit } => {
                write!(f, "It's too large to parse: the limit is {limit} bytes.")
            }
            Self::TooSlow { limit } => {
                let seconds = limit.as_secs_f32();
                write!(f, "It takes too long to parse: the limit is {seconds} s.")
            }
            Self::TooMuchMemory { limit } => {
                let mebibytes = limit / MIB;
                write!(
                    f,
                    "It takes too much memory to parse: the limit is {mebibytes} MiB."
                )
            }
            Self::NoThread(kind) => write!(f, "It has no thread to parse on: {kind}."),
        }
    }
}

impl std::error::Error for ParseError {}

/// A text to parse, as a whole or in parts, whose limits count all of its parses.
#[derive(Clone)]
pub struct Source {
    // Owned, since the thread of a parse that goes past a limit keeps it.
    text: Arc<str>,
    started: Instant,
    limits: Limits,
}

impl Source {
    /// Starts the clock of a text, or refuses one that is too large.
    pub fn new(text: &str, limits: Limits) -> Result<Self, ParseError> {
        if text.len() > limits.size {
            return Err(ParseError::TooLarge { limit: limits.size });
        }
        Ok(Self {
            text: text.into(),
            started: Instant::now(),
            limits,
        })
    }

    /// Parses the whole text.
    pub fn parse(&self, language: &Language) -> Result<Tree, ParseError> {
        self.parse_part(language, 0..self.text.len())
    }

    /// Parses one part of the text. The tree's bytes, rows and columns are those of the whole text.
    ///
    /// # Panics
    ///
    /// When the part isn't one of the text, or the grammar is for another version of Tree-sitter.
    pub fn parse_part(&self, language: &Language, part: Range<usize>) -> Result<Tree, ParseError> {
        let too_slow = ParseError::TooSlow {
            limit: self.limits.time,
        };
        if self.is_late() {
            return Err(too_slow);
        }
        let allowance = Allowance {
            memory: self.limits.memory,
            until: self.started + self.limits.time,
        };
        let stack = BASE_STACK + STACK_PER_BYTE * part.len();
        let (source, language) = (self.clone(), language.clone());
        // The parser is made and dropped in there, since dropping it takes as much stack.
        match within(allowance, stack, move || source.parse_here(&language, part)) {
            Ok(tree) => tree.ok_or(too_slow),
            Err(Stop::Time) => Err(too_slow),
            Err(Stop::Memory) => Err(ParseError::TooMuchMemory {
                limit: allowance.memory,
            }),
            Err(Stop::NoThread(kind)) => Err(ParseError::NoThread(kind)),
        }
    }

    /// Parses on this thread's own stack. Gives nothing when the time is up.
    fn parse_here(&self, language: &Language, part: Range<usize>) -> Option<Tree> {
        let mut parser = Parser::new();
        parser
            .set_language(language)
            .expect("the grammar is for this version of Tree-sitter");
        parser
            .set_included_ranges(&[tree_sitter::Range {
                start_byte: part.start,
                end_byte: part.end,
                start_point: self.point(part.start),
                end_point: self.point(part.end),
            }])
            .expect("one range is in order");
        let bytes = self.text.as_bytes();
        let mut check_time = |_: &_| {
            if self.is_late() {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        };
        parser.parse_with_options(
            &mut |offset, _| bytes.get(offset..).unwrap_or_default(),
            None,
            Some(ParseOptions::new().progress_callback(&mut check_time)),
        )
    }

    fn is_late(&self) -> bool {
        self.started.elapsed() >= self.limits.time
    }

    fn point(&self, offset: usize) -> Point {
        let before = &self.text[..offset];
        let line = before.rfind('\n').map_or(0, |end| end + 1);
        Point {
            row: before.matches('\n').count(),
            column: offset - line,
        }
    }
}
