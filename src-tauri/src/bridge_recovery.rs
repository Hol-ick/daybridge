use std::sync::Mutex;

pub struct BridgeRecovery {
    gate: Mutex<()>,
}

impl BridgeRecovery {
    pub const fn new() -> Self {
        Self { gate: Mutex::new(()) }
    }

    pub fn run(
        &self,
        replace_existing: bool,
        mut ready: impl FnMut() -> bool,
        start: impl FnOnce() -> Result<bool, String>,
    ) -> Result<bool, String> {
        // Recheck after waiting: another caller may have completed recovery.
        let _gate = self.gate.lock().unwrap_or_else(|error| error.into_inner());
        if !replace_existing && ready() {
            return Ok(false);
        }
        start()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::{AtomicBool, AtomicUsize, Ordering}, Arc, Barrier};
    use std::{thread, time::Duration};

    #[test]
    fn healthy_recovery_never_replaces_the_bridge() {
        let result = BridgeRecovery::new().run(false, || true, || panic!("healthy bridge replaced"));
        assert_eq!(result, Ok(false));
    }

    #[test]
    fn concurrent_watchdog_and_webviews_start_only_once() {
        let gate = Arc::new(BridgeRecovery::new());
        let ready = Arc::new(AtomicBool::new(false));
        let starts = Arc::new(AtomicUsize::new(0));
        let barrier = Arc::new(Barrier::new(4));
        let callers: Vec<_> = (0..4).map(|_| {
            let (gate, ready, starts, barrier) = (gate.clone(), ready.clone(), starts.clone(), barrier.clone());
            thread::spawn(move || {
                barrier.wait();
                gate.run(false, || ready.load(Ordering::Acquire), || {
                    starts.fetch_add(1, Ordering::AcqRel);
                    thread::sleep(Duration::from_millis(30));
                    ready.store(true, Ordering::Release);
                    Ok(true)
                }).unwrap()
            })
        }).collect();
        let performed = callers.into_iter().map(|c| usize::from(c.join().unwrap())).sum::<usize>();
        assert_eq!(starts.load(Ordering::Acquire), 1);
        assert_eq!(performed, 1);
    }

    #[test]
    fn initial_startup_can_still_replace_an_old_runtime() {
        assert_eq!(BridgeRecovery::new().run(true, || true, || Ok(true)), Ok(true));
    }

    #[test]
    fn failed_attempt_does_not_lock_out_the_next_recovery() {
        let gate = BridgeRecovery::new();
        assert!(gate.run(false, || false, || Err("unavailable".into())).is_err());
        assert_eq!(gate.run(false, || false, || Ok(true)), Ok(true));
    }
}
