//! Reading a request: its lines, its limits and the order of its messages.

use std::{
    collections::HashSet,
    io::{self, BufRead, Read},
};

use mergemap_contracts::{
    AnalyzerMessage, AnalyzerMessageContent, Id, ObjectId, PROTOCOL_VERSION, Side, Text,
};
use serde_json::{Value, error::Category};

/// The most a request can hold. The descriptions in `analyzer-message.schema.json` quote the
/// default of each.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// The bytes of one line, without its line end.
    pub line: usize,
    /// The bytes of UTF-8 in one chunk.
    pub chunk: usize,
    /// The bytes of UTF-8 in one file.
    pub file: usize,
    /// The bytes of all the lines up to `end`, with their line ends.
    pub request: usize,
    /// The `file` messages, both sides together.
    pub files: usize,
}

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;

/// The bytes of one line, without its line end, in a request and in an answer.
pub(crate) const LINE_LIMIT: usize = MIB;

impl Default for Limits {
    fn default() -> Self {
        Self {
            // JSON can write one byte as six, so a line has room for any full chunk.
            line: LINE_LIMIT,
            chunk: 128 * KIB,
            file: 10 * MIB,
            request: 512 * MIB,
            files: 200_000,
        }
    }
}

/// One file of a request, on one side.
pub(crate) struct SentFile {
    pub id: Id,
    pub side: Side,
    pub path: Text,
    /// Which text it is: two files with the same blob have the same one.
    pub blob: ObjectId,
    pub content: Content,
}

pub(crate) enum Content {
    Text(String),
    Binary,
    Truncated,
    Inaccessible,
}

/// A request whose first line couldn't open it.
pub(crate) struct Unopened {
    /// The request's ID, when the line had a valid one.
    pub request_id: Option<Id>,
    pub message: String,
}

/// Why a request stops before its answer.
pub(crate) enum Stop {
    Cancelled,
    /// The request isn't one the engine can answer. The message quotes no source.
    Refused(String),
}

impl From<String> for Stop {
    fn from(message: String) -> Self {
        Self::Refused(message)
    }
}

/// Reads one request, a file at a time.
pub(crate) struct RequestReader<R> {
    lines: Lines<R>,
    limits: Limits,
    request_id: Id,
    files: usize,
    sent_ids: HashSet<(Side, Id)>,
    sent_paths: HashSet<(Side, Text)>,
}

impl<R: BufRead> RequestReader<R> {
    /// Reads the `analyze` message.
    pub fn open(input: R, limits: Limits) -> Result<Self, Unopened> {
        let mut lines = Lines {
            input,
            buffer: Vec::new(),
            number: 0,
            bytes: 0,
        };
        let unopened = |message| Unopened {
            request_id: None,
            message,
        };
        let line = lines
            .next(&limits)
            .map_err(unopened)?
            .ok_or_else(|| unopened("The input is empty.".to_owned()))?;
        // Read loosely first, since another protocol version can have another shape.
        let document: Value =
            serde_json::from_slice(line).map_err(|error| unopened(describe(&error, 1)))?;
        let request_id = document
            .get("requestId")
            .and_then(Value::as_str)
            .and_then(|id| Id::try_from(id).ok())
            .ok_or_else(|| unopened("Line 1 has no request ID.".to_owned()))?;
        let refused = |message| Unopened {
            request_id: Some(request_id.clone()),
            message,
        };
        if document.get("type").and_then(Value::as_str) == Some("analyze")
            && let Some(found) = document.get("protocolVersion").and_then(Value::as_u64)
            && found != u64::from(PROTOCOL_VERSION)
        {
            return Err(refused(format!(
                "This request uses protocol version {found}, and this engine reads version {PROTOCOL_VERSION}."
            )));
        }
        let message =
            serde_json::from_value(document).map_err(|error| refused(describe(&error, 1)))?;
        match message {
            AnalyzerMessage::Analyze { .. } => Ok(Self {
                lines,
                limits,
                request_id,
                files: 0,
                sent_ids: HashSet::new(),
                sent_paths: HashSet::new(),
            }),
            _ => Err(refused(
                "Line 1 isn't an `analyze` message, which opens a request.".to_owned(),
            )),
        }
    }

    pub fn request_id(&self) -> &Id {
        &self.request_id
    }

    /// The next file with all of its text, or nothing once `end` has closed the request.
    pub fn next_file(&mut self) -> Result<Option<SentFile>, Stop> {
        match self.next_message()? {
            AnalyzerMessage::File {
                file_id,
                side,
                path,
                blob,
                content,
                ..
            } => {
                self.admit(&file_id, side, &path)?;
                let content = match content {
                    AnalyzerMessageContent::Text => Content::Text(self.text_of(&file_id, side)?),
                    AnalyzerMessageContent::Binary => Content::Binary,
                    AnalyzerMessageContent::Truncated => Content::Truncated,
                    AnalyzerMessageContent::Inaccessible => Content::Inaccessible,
                };
                Ok(Some(SentFile {
                    id: file_id,
                    side,
                    path,
                    blob,
                    content,
                }))
            }
            AnalyzerMessage::End { files, .. } => {
                let sent = self.files;
                if usize::try_from(files).ok() == Some(sent) {
                    Ok(None)
                } else {
                    Err(
                        format!("The request ends after {sent} files, and says it has {files}.")
                            .into(),
                    )
                }
            }
            _ => Err(self.out_of_order("a `file` or an `end` message")),
        }
    }

    /// Reads on after `end`, for a `cancel` and nothing else. Returns whether one came before the
    /// input ended.
    pub fn wait_for_cancel(mut self) -> bool {
        loop {
            // Nothing here is kept, so only the line's own limit counts.
            self.lines.bytes = 0;
            match self.lines.next(&self.limits) {
                Ok(Some(line)) => {
                    if let Ok(AnalyzerMessage::Cancel { request_id }) = serde_json::from_slice(line)
                        && request_id == self.request_id
                    {
                        return true;
                    }
                }
                Ok(None) => return false,
                Err(_) => {
                    // The rest of a line that is too long. An input that fails has ended.
                    if !matches!(self.lines.input.skip_until(b'\n'), Ok(skipped) if skipped > 0) {
                        return false;
                    }
                }
            }
        }
    }

    /// Counts a `file` message, and refuses one side's second file with the same ID or path.
    fn admit(&mut self, id: &Id, side: Side, path: &Text) -> Result<(), Stop> {
        let limit = self.limits.files;
        if self.files == limit {
            return Err(format!("The request is over the file count limit of {limit}.").into());
        }
        self.files += 1;
        let line = self.lines.number;
        if !self.sent_ids.insert((side, id.clone())) {
            return Err(format!(
                "Line {line} sends the file {:?} a second time on one side.",
                **id
            )
            .into());
        }
        if !self.sent_paths.insert((side, path.clone())) {
            return Err(format!(
                "Line {line} sends the file {:?} at a path another file of its side has.",
                **id
            )
            .into());
        }
        Ok(())
    }

    /// The text of the file just announced, from its chunks.
    fn text_of(&mut self, id: &Id, side: Side) -> Result<String, Stop> {
        let mut text = String::new();
        let mut expected = 0;
        loop {
            let (last, data) = match self.next_message()? {
                AnalyzerMessage::Source {
                    file_id,
                    side: of,
                    index,
                    last,
                    data,
                    ..
                } if file_id == *id && of == side && index == expected => (last, data),
                _ => {
                    return Err(
                        self.out_of_order(&format!("chunk {expected} of the file {:?}", **id))
                    );
                }
            };
            let Limits { chunk, file, .. } = self.limits;
            if data.len() > chunk {
                return Err(format!(
                    "Chunk {expected} of the file {:?} is over the chunk limit of {chunk} bytes.",
                    **id
                )
                .into());
            }
            if text.len() + data.len() > file {
                return Err(format!(
                    "The file {:?} is over the file limit of {file} bytes.",
                    **id
                )
                .into());
            }
            text.push_str(&data);
            if last {
                return Ok(text);
            }
            expected += 1;
        }
    }

    /// The next message of this request. A `cancel` stops it here, wherever it comes.
    fn next_message(&mut self) -> Result<AnalyzerMessage, Stop> {
        let Some(line) = self.lines.next(&self.limits)? else {
            return Err("The input ended before the request did.".to_owned().into());
        };
        // `lines` is still borrowed by `line`, so the number is read after the parse.
        let message = serde_json::from_slice(line);
        let number = self.lines.number;
        let message = message.map_err(|error| describe(&error, number))?;
        if *request_id_of(&message) != self.request_id {
            return Err(format!("Line {number} is of another request.").into());
        }
        match message {
            AnalyzerMessage::Cancel { .. } => Err(Stop::Cancelled),
            message => Ok(message),
        }
    }

    fn out_of_order(&self, expected: &str) -> Stop {
        Stop::Refused(format!(
            "Line {} is out of order: {expected} comes next.",
            self.lines.number
        ))
    }
}

fn request_id_of(message: &AnalyzerMessage) -> &Id {
    match message {
        AnalyzerMessage::Analyze { request_id, .. }
        | AnalyzerMessage::File { request_id, .. }
        | AnalyzerMessage::Source { request_id, .. }
        | AnalyzerMessage::End { request_id, .. }
        | AnalyzerMessage::Cancel { request_id }
        | AnalyzerMessage::Facts { request_id, .. }
        | AnalyzerMessage::Diagnostic { request_id, .. }
        | AnalyzerMessage::Coverage { request_id, .. }
        | AnalyzerMessage::Complete { request_id, .. }
        | AnalyzerMessage::Failed { request_id, .. } => request_id,
    }
}

/// Says where a line is wrong. The error's own text can quote the line, which holds source.
fn describe(error: &serde_json::Error, number: usize) -> String {
    let problem = match error.classify() {
        Category::Syntax | Category::Io => "isn't valid JSON",
        Category::Eof => "ends before its JSON does",
        Category::Data => "isn't a message this engine reads",
    };
    match error.column() {
        0 => format!("Line {number} {problem}."),
        column => format!("Line {number} {problem}, at column {column}."),
    }
}

/// The input's lines, each held to the limits before it's kept.
struct Lines<R> {
    input: R,
    buffer: Vec<u8>,
    /// The lines read so far, which is the last one's number.
    number: usize,
    /// The bytes read so far.
    bytes: usize,
}

impl<R: BufRead> Lines<R> {
    /// The next line without its line end, or nothing at the end of the input.
    fn next(&mut self, limits: &Limits) -> Result<Option<&[u8]>, String> {
        self.buffer.clear();
        self.number += 1;
        let number = self.number;
        // One more than the limit is enough to tell a line that is over it from one that isn't.
        let read = self
            .input
            .by_ref()
            .take(limits.line as u64 + 1)
            .read_until(b'\n', &mut self.buffer)
            .map_err(|error: io::Error| {
                format!("Line {number} can't be read: {}.", error.kind())
            })?;
        if read == 0 {
            return Ok(None);
        }
        self.bytes += read;
        if self.buffer.last() == Some(&b'\n') {
            self.buffer.pop();
        }
        if self.buffer.len() > limits.line {
            return Err(format!(
                "Line {number} is over the line limit of {} bytes.",
                limits.line
            ));
        }
        if self.bytes > limits.request {
            return Err(format!(
                "The request is over the request limit of {} bytes.",
                limits.request
            ));
        }
        Ok(Some(&self.buffer))
    }
}
