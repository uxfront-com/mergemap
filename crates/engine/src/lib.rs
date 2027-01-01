//! The analysis engine: it reads one request, runs the language adapters over it and answers
//! with facts, diagnostics and coverage for every file, with the links of an HTTP call to its route,
//! and with those of a SCIP index that matches. It reads and writes only the streams it's handed,
//! and knows no language or framework itself.

mod analysis;
mod base64;
mod cache;
mod facts;
mod http;
mod index;
mod registry;
mod request;
mod serve;

pub use registry::{Registry, RegistryError};
pub use request::Limits;
pub use serve::{Failure, serve};

/// The engine's own ID among the analyzers of a result.
const ENGINE_ID: &str = "mergemap-engine";
