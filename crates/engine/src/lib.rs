//! The analysis engine: it reads one request, runs the language adapters over it and answers
//! with facts, diagnostics and coverage for every file. It reads and writes only the streams it's
//! handed, and knows no language itself.

mod analysis;
mod cache;
mod facts;
mod registry;
mod request;
mod serve;

pub use registry::{Registry, RegistryError};
pub use request::Limits;
pub use serve::{Failure, serve};

/// The engine's own ID among the analyzers of a result.
const ENGINE_ID: &str = "mergemap-engine";
