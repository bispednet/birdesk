use super::{audio_playback, AUDIO_BUFFER_MS};
use hbb_common::log;
use ringbuf::traits::{Consumer, Observer, RingBuffer};
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

const SHRINK_INTERVAL: Duration = Duration::from_secs(12);
const HISTOGRAM_BUCKETS: usize = 30;

/// A bounded PCM queue shared with one playback callback. Timing and occupancy
/// statistics belong to this session, never to a process-wide mutable static.
pub(super) struct AudioBuffer {
    pub(super) samples: Arc<Mutex<ringbuf::HeapRb<f32>>>,
    samples_per_second: usize,
    channels: usize,
    occupancy_histogram: [usize; HISTOGRAM_BUCKETS],
    pub(super) discontinuity_generation: Arc<AtomicUsize>,
    last_shrink: Option<Instant>,
}

impl Default for AudioBuffer {
    fn default() -> Self {
        Self {
            samples: Arc::new(Mutex::new(ringbuf::HeapRb::new(
                48_000 * 2 * AUDIO_BUFFER_MS / 1_000,
            ))),
            samples_per_second: 48_000 * 2,
            channels: 2,
            occupancy_histogram: [0; HISTOGRAM_BUCKETS],
            discontinuity_generation: Arc::new(AtomicUsize::new(0)),
            last_shrink: None,
        }
    }
}

impl AudioBuffer {
    pub(super) fn resize(&mut self, sample_rate: usize, channels: usize) {
        let samples_per_second = sample_rate * channels;
        let capacity = samples_per_second * AUDIO_BUFFER_MS / 1_000;
        let mut buffer = self.samples.lock().unwrap();
        let old_capacity = buffer.capacity().get();
        if capacity != old_capacity || channels != self.channels {
            let discarded = !buffer.is_empty();
            *buffer = ringbuf::HeapRb::new(capacity);
            if discarded {
                self.signal_discontinuity();
            }
            self.samples_per_second = samples_per_second;
            self.channels = channels;
            self.occupancy_histogram = [0; HISTOGRAM_BUCKETS];
            self.last_shrink = None;
            log::info!("Audio buffer resized from {old_capacity} to {capacity}");
        }
    }

    fn try_shrink(&mut self, having: usize) {
        let bucket = ((having * 10) / self.samples_per_second).min(HISTOGRAM_BUCKETS - 1);
        self.occupancy_histogram[bucket] += 1;

        let now = Instant::now();
        match self.last_shrink {
            None => {
                self.last_shrink = Some(now);
                return;
            }
            Some(last) if now.duration_since(last) < SHRINK_INTERVAL => return,
            Some(_) => self.last_shrink = Some(now),
        }

        let histogram = std::mem::replace(&mut self.occupancy_histogram, [0; HISTOGRAM_BUCKETS]);
        // Select the lowest observed occupancy and the most frequent occupancy.
        let zero = histogram.iter().take_while(|count| **count == 0).count() * 2 / 3;
        let mut max = 0;
        for bucket in 1..HISTOGRAM_BUCKETS {
            if histogram[bucket] > histogram[max] {
                max = bucket;
            }
        }

        // Keep at least 600ms of normal buffering. Remove only complete frames,
        // including mono and surround formats, so channel order stays intact.
        const N: usize = 4;
        if max < 6 {
            return;
        }
        max = max.min(zero * N);
        let mut buffer = self.samples.lock().unwrap();
        let cap = buffer.capacity().get();
        let having = buffer.occupied_len();
        let skip = (cap * max / (HISTOGRAM_BUCKETS * N)) / self.channels * self.channels;
        if having > skip * 3 && skip > 0 {
            buffer.skip(skip);
            let generation = self.signal_discontinuity();
            drop(buffer);
            log::info!("skip {skip}, based {max} {zero}, generation={generation}");
        }
    }

    /// The caller must hold the PCM buffer lock while signaling the discard.
    fn signal_discontinuity(&self) -> usize {
        self.discontinuity_generation
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_add(1)
    }

    /// Keep the latest AUDIO_BUFFER_MS milliseconds when the queue is full.
    fn append_pcm2(&self, samples: &[f32]) -> usize {
        let mut buffer = self.samples.lock().unwrap();
        let capacity = buffer.capacity().get();
        let requested = buffer.occupied_len() + samples.len();
        buffer.push_slice_overwrite(samples);
        let discard =
            (requested > capacity).then(|| (requested - capacity, self.signal_discontinuity()));
        let occupied = buffer.occupied_len();
        drop(buffer);
        if let Some((discarded, generation)) = discard {
            hbb_common::throttled_log!(
                audio_playback::AUDIO_PLAYBACK_LOG_INTERVAL,
                debug,
                "Audio buffer capacity discard: samples={discarded}, generation={generation}"
            );
        }
        occupied
    }

    pub(super) fn append_pcm(&mut self, samples: &[f32]) {
        let occupied = self.append_pcm2(samples);
        self.try_shrink(occupied);
    }
}

#[cfg(test)]
#[path = "audio_buffer_tests.rs"]
mod tests;
