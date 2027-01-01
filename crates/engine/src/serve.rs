//! Answering one request over a pair of streams, and stopping when it's cancelled.
//!
//! One thread reads the request and another analyzes it, with a few helpers of its own, so a
//! `cancel` is read at once, whatever an adapter does. The caller's thread waits for whichever ends
//! the request first.

use std::{
    fmt,
    io::{self, BufRead, BufWriter, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{
        Arc, Mutex, PoisonError,
        mpsc::{self, Receiver, Sender},
    },
    thread,
    time::Duration,
};

use mergemap_contracts::{AnalyzerMessage, Id};

use crate::{
    analysis::{Analysis, text},
    index::Indexes,
    registry::Registry,
    request::{Limits, RequestReader, Sent, Stop},
};

/// How long the last message may wait for a caller that has stopped reading. With it, a
/// cancelled request ends well within a second.
const LAST_WORD: Duration = Duration::from_millis(500);

/// Why a request got no answer. It quotes no source, so it can go to a log.
#[derive(Debug)]
pub struct Failure(String);

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Failure {}

/// What ends a request.
enum Ending {
    Answered,
    /// The output couldn't be written, so nothing more is.
    Unwritable(io::ErrorKind),
    Failed(String),
}

/// What the reading thread hands the analyzing one.
enum Input {
    Part(Sent),
    /// The request is whole. Without it, nothing is answered.
    End,
}

/// Reads one request, runs the adapters over it and writes the answer.
///
/// It writes `complete` last, or `failed` once it knows the request's ID, and never both. After a
/// failure or a `cancel` its threads may still run, so the caller ends the process.
pub fn serve(
    input: impl BufRead + Send + 'static,
    output: impl Write + Send + 'static,
    registry: Registry,
    limits: Limits,
) -> Result<(), Failure> {
    let output = Arc::new(Output::new(output));
    let mut request = match RequestReader::open(input, limits) {
        Ok(request) => request,
        Err(unopened) => {
            return match unopened.request_id {
                Some(request_id) => fail(output, request_id, unopened.message),
                None => Err(Failure(unopened.message)),
            };
        }
    };
    let request_id = request.request_id().clone();
    let indexes = Indexes::new(request.revisions().clone(), limits.indexes);
    let (ending, endings) = mpsc::channel();
    // It has no bound of its own: the request's limit bounds what can wait in it.
    let (files, sent) = mpsc::channel();
    spawn(ending.clone(), move || {
        read(&mut request, &files).or_else(|| {
            drop(files);
            request.wait_for_cancel().then(cancelled)
        })
    });
    let (writer, id) = (Arc::clone(&output), request_id.clone());
    spawn(ending, move || {
        analyze(&sent, Analysis::new(&registry, indexes), &id, &writer)
    });

    match endings.recv() {
        Ok(Ending::Answered) => Ok(()),
        Ok(Ending::Unwritable(kind)) => Err(unwritable(kind)),
        Ok(Ending::Failed(message)) => fail(output, request_id, message),
        Err(_) => fail(output, request_id, BROKEN.to_owned()),
    }
}

const BROKEN: &str = "The engine stopped unexpectedly.";

fn cancelled() -> Ending {
    Ending::Failed("The request was cancelled.".to_owned())
}

fn unwritable(kind: io::ErrorKind) -> Failure {
    Failure(format!("The output can't be written: {kind}."))
}

/// Runs a thread that reports how it ended the request, if it did. A panic is an ending too,
/// since the caller's thread would wait for the other thread without one.
fn spawn(endings: Sender<Ending>, work: impl FnOnce() -> Option<Ending> + Send + 'static) {
    thread::spawn(move || {
        let ending = catch_unwind(AssertUnwindSafe(work))
            .unwrap_or_else(|_| Some(Ending::Failed(BROKEN.to_owned())));
        if let Some(ending) = ending {
            // Nobody listens once the request has ended.
            let _ = endings.send(ending);
        }
    });
}

/// Hands over each part of the request, and gives an ending only for one that stops early.
fn read(request: &mut RequestReader<impl BufRead>, files: &Sender<Input>) -> Option<Ending> {
    loop {
        let input = match request.next_part() {
            Ok(Some(part)) => Input::Part(part),
            Ok(None) => Input::End,
            Err(Stop::Cancelled) => return Some(cancelled()),
            Err(Stop::Refused(message)) => return Some(Ending::Failed(message)),
        };
        let is_end = matches!(input, Input::End);
        // An analysis that stopped early has reported its own ending.
        if files.send(input).is_err() || is_end {
            return None;
        }
    }
}

/// Analyzes the parts as they come, and answers once the request is whole.
fn analyze(
    sent: &Receiver<Input>,
    mut analysis: Analysis<'_>,
    request_id: &Id,
    output: &Output,
) -> Option<Ending> {
    loop {
        match sent.recv() {
            Ok(Input::Part(Sent::Index(index))) => analysis.add_index(index),
            Ok(Input::Part(Sent::File(file))) => analysis.add(file),
            Ok(Input::End) => break,
            // The reader stopped early, and reported why.
            Err(_) => return None,
        }
    }
    for message in analysis.finish(request_id) {
        match output.write(&message) {
            Ok(true) => {}
            Ok(false) => return None,
            Err(error) => return Some(Ending::Unwritable(error.kind())),
        }
    }
    Some(Ending::Answered)
}

/// Writes `failed` as the last message. A caller that no longer reads can block a write for
/// good, so another thread writes it, and this one waits only so long.
fn fail(output: Arc<Output>, request_id: Id, message: String) -> Result<(), Failure> {
    let failure = Failure(message.clone());
    let failed = AnalyzerMessage::Failed {
        request_id,
        message: text(message),
    };
    let (done, written) = mpsc::channel();
    thread::spawn(move || {
        // Nobody listens after the wait.
        let _ = done.send(output.write(&failed));
    });
    match written.recv_timeout(LAST_WORD) {
        // `complete` was out first, so the request was answered.
        Ok(Ok(false)) => Ok(()),
        _ => Err(failure),
    }
}

/// The output, one line at a time and nothing after the last message.
struct Output(Mutex<Lines>);

struct Lines {
    writer: BufWriter<Box<dyn Write + Send>>,
    ended: bool,
}

impl Output {
    fn new(writer: impl Write + Send + 'static) -> Self {
        Self(Mutex::new(Lines {
            writer: BufWriter::new(Box::new(writer)),
            ended: false,
        }))
    }

    /// Writes one message, unless the last one is out. Returns whether it did.
    fn write(&self, message: &AnalyzerMessage) -> io::Result<bool> {
        let mut lines = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if lines.ended {
            return Ok(false);
        }
        serde_json::to_writer(&mut lines.writer, message)?;
        lines.writer.write_all(b"\n")?;
        if matches!(
            message,
            AnalyzerMessage::Complete { .. } | AnalyzerMessage::Failed { .. }
        ) {
            lines.writer.flush()?;
            lines.ended = true;
        }
        Ok(true)
    }
}
