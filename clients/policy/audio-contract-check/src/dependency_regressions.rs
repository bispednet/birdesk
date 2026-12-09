use ringbuf::traits::{Consumer, Observer, Producer};
use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
};

/// Regression for RUSTSEC-2026-0293. Audio uses f32 (no Drop), but the selected
/// dependency must also advance its read index when an arbitrary Drop unwinds.
#[test]
fn skipped_or_cleared_items_are_not_dropped_twice_after_unwind() {
    struct DropProbe<'a> {
        index: usize,
        drops: &'a [AtomicUsize],
        panic_once: &'a AtomicBool,
    }
    impl Drop for DropProbe<'_> {
        fn drop(&mut self) {
            self.drops[self.index].fetch_add(1, Ordering::SeqCst);
            if self.index == 1 && self.panic_once.swap(false, Ordering::SeqCst) {
                panic!("injected destructor unwind");
            }
        }
    }

    for clear in [false, true] {
        let drops: Vec<_> = (0..4).map(|_| AtomicUsize::new(0)).collect();
        let panic_once = AtomicBool::new(true);
        let mut buffer = ringbuf::HeapRb::new(4);
        for index in 0..4 {
            assert!(buffer
                .try_push(DropProbe {
                    index,
                    drops: &drops,
                    panic_once: &panic_once
                })
                .is_ok());
        }
        let result = catch_unwind(AssertUnwindSafe(|| {
            if clear {
                buffer.clear();
            } else {
                buffer.skip(3);
            }
        }));
        assert!(result.is_err());
        assert_eq!(
            buffer.occupied_len(),
            2,
            "unwound entries remain marked occupied"
        );
        drop(buffer);
        assert_eq!(
            drops
                .iter()
                .map(|count| count.load(Ordering::SeqCst))
                .collect::<Vec<_>>(),
            vec![1; 4]
        );
    }
}
