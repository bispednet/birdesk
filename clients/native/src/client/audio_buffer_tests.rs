use super::*;

fn drain(buffer: &AudioBuffer) -> Vec<f32> {
    buffer.samples.lock().unwrap().pop_iter().collect()
}

#[test]
fn overflow_retains_latest_samples_and_signals_discontinuity_once() {
    let mut buffer = AudioBuffer::default();
    buffer.resize(2, 2);
    assert_eq!(buffer.samples.lock().unwrap().capacity().get(), 12);
    assert_eq!(buffer.append_pcm2(&[0.0, 1.0, 2.0, 3.0]), 4);
    assert_eq!(buffer.discontinuity_generation.load(Ordering::Relaxed), 0);

    let input: Vec<f32> = (4..20).map(|value| value as f32).collect();
    assert_eq!(buffer.append_pcm2(&input), 12);
    assert_eq!(buffer.discontinuity_generation.load(Ordering::Relaxed), 1);
    assert_eq!(
        drain(&buffer),
        (8..20).map(|value| value as f32).collect::<Vec<_>>()
    );
}

#[test]
fn overwrite_preserves_order_when_the_queue_wraps() {
    let mut buffer = AudioBuffer::default();
    buffer.resize(2, 2);
    buffer.append_pcm2(&(0..10).map(|value| value as f32).collect::<Vec<_>>());
    buffer.samples.lock().unwrap().skip(8);
    buffer.append_pcm2(&(10..22).map(|value| value as f32).collect::<Vec<_>>());
    assert_eq!(
        drain(&buffer),
        (10..22).map(|value| value as f32).collect::<Vec<_>>()
    );
    assert_eq!(buffer.discontinuity_generation.load(Ordering::Relaxed), 1);
}

#[test]
fn identical_resize_preserves_pcm_but_format_change_discards_old_frames() {
    let mut buffer = AudioBuffer::default();
    let samples = buffer.samples.clone();
    buffer.append_pcm(&[0.25, -0.25]);
    let last_shrink = buffer.last_shrink;
    buffer.resize(48_000, 2);
    assert_eq!(buffer.last_shrink, last_shrink);
    assert_eq!(buffer.samples.lock().unwrap().occupied_len(), 2);
    assert_eq!(buffer.discontinuity_generation.load(Ordering::Relaxed), 0);

    // Same sample capacity, different channel interpretation must not replay
    // stereo frames as mono or retain stale occupancy statistics.
    buffer.resize(96_000, 1);
    assert!(Arc::ptr_eq(&samples, &buffer.samples));
    assert!(buffer.samples.lock().unwrap().is_empty());
    assert!(buffer.last_shrink.is_none());
    assert_eq!(buffer.occupancy_histogram, [0; HISTOGRAM_BUCKETS]);
    assert_eq!(buffer.discontinuity_generation.load(Ordering::Relaxed), 1);
}

#[test]
fn shrink_is_independent_per_session_and_keeps_complete_surround_frames() {
    let mut due = AudioBuffer::default();
    let mut recent = AudioBuffer::default();
    for buffer in [&mut due, &mut recent] {
        // A non-round sample rate makes the old stereo-only skip alignment
        // drop a partial frame for this six-channel stream.
        buffer.resize(1_003, 6);
        let frame: [f32; 6] = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
        buffer.append_pcm(&frame.repeat(2_006));
        assert_eq!(buffer.samples.lock().unwrap().occupied_len(), 12_036);
    }
    due.last_shrink = Some(Instant::now() - SHRINK_INTERVAL);
    recent.last_shrink = Some(Instant::now());

    due.try_shrink(12_036);
    recent.try_shrink(12_036);

    assert_eq!(recent.samples.lock().unwrap().occupied_len(), 12_036);
    assert_eq!(recent.discontinuity_generation.load(Ordering::Relaxed), 0);
    let retained = drain(&due);
    assert!(retained.len() < 12_036);
    assert_eq!(retained.len() % 6, 0);
    assert_eq!(&retained[..6], &[0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
    assert_eq!(due.discontinuity_generation.load(Ordering::Relaxed), 1);
}

#[test]
fn shrink_defers_when_occupancy_is_low() {
    let mut buffer = AudioBuffer::default();
    buffer.append_pcm(&[0.25, -0.25]);
    buffer.last_shrink = Some(Instant::now() - SHRINK_INTERVAL);
    buffer.try_shrink(2);
    assert_eq!(drain(&buffer), vec![0.25, -0.25]);
    assert_eq!(buffer.discontinuity_generation.load(Ordering::Relaxed), 0);
}
