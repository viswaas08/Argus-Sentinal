use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncScheduleConfig {
    pub sampling_interval_secs: u64,
    pub aggregation_interval_secs: u64,
    pub heartbeat_interval_secs: u64,
    pub telemetry_sync_interval_secs: u64,
}

impl Default for SyncScheduleConfig {
    fn default() -> Self {
        Self {
            sampling_interval_secs: 15,
            aggregation_interval_secs: 60,
            heartbeat_interval_secs: 120,
            telemetry_sync_interval_secs: 7200, // 2 hours default, configurable
        }
    }
}

pub fn backoff_with_jitter(attempt: u32, base_secs: u64, max_secs: u64) -> Duration {
    let exp = base_secs.saturating_mul(1u64 << attempt.min(6));
    let capped = exp.min(max_secs);
    let jitter_ms = (std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as u64)
        .unwrap_or(0))
        % 500;
    Duration::from_secs(capped) + Duration::from_millis(jitter_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_sync_config_uses_hybrid_2h_telemetry_and_2m_heartbeat() {
        let cfg = SyncScheduleConfig::default();
        assert_eq!(cfg.sampling_interval_secs, 15);
        assert_eq!(cfg.heartbeat_interval_secs, 120);
        assert_eq!(cfg.telemetry_sync_interval_secs, 7200);
        let d = backoff_with_jitter(2, 2, 60);
        assert!(d >= Duration::from_secs(8) && d < Duration::from_secs(9));
    }
}
