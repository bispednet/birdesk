#![allow(dead_code)]

// Import production sources directly; only hbb_common's public dependency
// reexports are provided locally to avoid desktop capture/transport build deps.
extern crate self as hbb_common;
pub use log;
pub use thiserror;

#[path = "../../../native/src/audio_resampler.rs"]
mod audio_resampler;
#[path = "../../../native/libs/hbb_common/src/log_throttle.rs"]
pub mod log_throttle;

const AUDIO_BUFFER_MS: usize = 3_000;

#[path = "../../../native/src/client/audio_playback.rs"]
mod audio_playback;

#[path = "../../../native/src/client/audio_buffer.rs"]
mod audio_buffer;

#[cfg(test)]
mod dependency_regressions;
