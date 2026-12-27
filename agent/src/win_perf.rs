#![cfg(target_os = "windows")]

use windows::core::PCWSTR;
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterValue,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE, PDH_FMT_DOUBLE,
};

pub fn sample_disk_queue_length() -> Option<f64> {
    let counter_path: Vec<u16> = "\\PhysicalDisk(_Total)\\Avg. Disk Queue Length\0"
        .encode_utf16()
        .collect();

    // SAFETY: Win32 pdh.dll query lifecycle with owned query handle closed before return.
    unsafe {
        let mut query = 0isize;
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
            return None;
        }
        let mut counter = 0isize;
        if PdhAddEnglishCounterW(query, PCWSTR(counter_path.as_ptr()), 0, &mut counter) != 0 {
            let _ = PdhCloseQuery(query);
            return None;
        }
        if PdhCollectQueryData(query) != 0 {
            let _ = PdhCloseQuery(query);
            return None;
        }
        let mut val = PDH_FMT_COUNTERVALUE::default();
        let status = PdhGetFormattedCounterValue(counter, PDH_FMT_DOUBLE, None, &mut val);
        let _ = PdhCloseQuery(query);
        if status == 0 {
            Some(val.Anonymous.doubleValue)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pdh_queries_disk_queue_without_crashing() {
        if let Some(v) = sample_disk_queue_length() {
            assert!(v >= 0.0);
        }
    }
}
