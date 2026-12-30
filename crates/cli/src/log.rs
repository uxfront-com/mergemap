//! Standard error, written by a thread of its own. A caller can close it or stop reading it, and
//! neither may stop an answer or a cancel, as `eprintln!` would: it panics on the first and waits
//! on the second.

use std::{
    io::{self, Write},
    sync::mpsc::{self, Sender},
    thread,
    time::Duration,
};

/// How long the process waits, as it ends, for lines nobody reads.
const LAST_LINES: Duration = Duration::from_millis(200);

/// Writes lines to standard error, and never fails or waits.
#[derive(Clone)]
pub(crate) struct Log(Sender<Entry>);

enum Entry {
    Line(String),
    /// Answered once every line before it is written.
    Flush(Sender<()>),
}

impl Log {
    pub fn start() -> Self {
        let (entries, written) = mpsc::channel();
        thread::spawn(move || {
            for entry in written {
                match entry {
                    // A line that can't be written has no reader to miss it.
                    Entry::Line(line) => {
                        let _ = io::stderr().write_all(line.as_bytes());
                    }
                    Entry::Flush(done) => {
                        let _ = done.send(());
                    }
                }
            }
        });
        Self(entries)
    }

    pub fn line(&self, message: &str) {
        // The thread lasts as long as the process, so there is always a receiver.
        let _ = self
            .0
            .send(Entry::Line(format!("mergemap-engine: {message}\n")));
    }

    /// Gives the lines so far a moment to be written, before the process ends.
    pub fn flush(&self) {
        let (done, flushed) = mpsc::channel();
        let _ = self.0.send(Entry::Flush(done));
        let _ = flushed.recv_timeout(LAST_LINES);
    }
}
