//! The `mergemap-engine` executable, apart from its list of adapters: standard input and output,
//! what reaches standard error, and the exit code.

mod log;

use std::{
    io::{self, BufReader},
    panic,
    process::ExitCode,
};

use mergemap_engine::{Limits, Registry, serve};
use mergemap_language_core::LanguageAnalyzer;

use crate::log::Log;

/// Answers the one request on standard input, with these adapters. The process has to end when
/// this returns, since a cancelled request can leave a thread running.
///
/// The exit code is 0 only for a request that was answered.
pub fn run(adapters: Vec<Box<dyn LanguageAnalyzer>>) -> ExitCode {
    let log = Log::start();
    let panics = log.clone();
    // A panic's message can quote the source it was reading, so only its place is printed.
    panic::set_hook(Box::new(move |info| {
        let place = info
            .location()
            .map_or("an unknown place".to_owned(), ToString::to_string);
        panics.line(&format!("stopped unexpectedly at {place}"));
    }));
    let answered = Registry::new(adapters)
        .map_err(|error| error.to_string())
        .and_then(|registry| {
            let input = BufReader::new(io::stdin());
            serve(input, io::stdout(), registry, Limits::default())
                .map_err(|failure| failure.to_string())
        });
    let code = match answered {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            log.line(&message);
            ExitCode::FAILURE
        }
    };
    log.flush();
    code
}
