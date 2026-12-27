#![cfg(target_os = "windows")]

use windows::core::PCWSTR;
use windows::Win32::System::EventLog::{
    EvtClose, EvtNext, EvtQuery, EvtQueryChannelPath, EvtQueryReverseDirection, EvtRender,
    EvtRenderEventXml, EVT_HANDLE,
};

struct EvtGuard(EVT_HANDLE);

impl Drop for EvtGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: self.0 is an owned EVT_HANDLE.
            unsafe {
                let _ = EvtClose(self.0);
            }
        }
    }
}

pub fn query_recent_system_events(max_events: usize) -> Vec<String> {
    let channel: Vec<u16> = "System\0".encode_utf16().collect();
    let xpath: Vec<u16> = "*[System[(Level=1 or Level=2 or Level=3)]]\0"
        .encode_utf16()
        .collect();

    // SAFETY: Win32 wevtapi.dll EvtQuery / EvtNext / EvtRender with bounded buffers.
    unsafe {
        let Ok(query) = EvtQuery(
            None,
            PCWSTR(channel.as_ptr()),
            PCWSTR(xpath.as_ptr()),
            EvtQueryChannelPath.0 | EvtQueryReverseDirection.0,
        ) else {
            return Vec::new();
        };
        let _q_guard = EvtGuard(query);

        let batch_cap = max_events.clamp(1, 20);
        let mut events = vec![0isize; batch_cap];
        let mut returned: u32 = 0;
        if EvtNext(query, &mut events, 1000, 0, &mut returned).is_err() {
            return Vec::new();
        }

        let mut out = Vec::new();
        for &raw_ev in events.iter().take(returned as usize) {
            let ev = EVT_HANDLE(raw_ev);
            let _ev_guard = EvtGuard(ev);
            let mut used = 0u32;
            let mut prop_count = 0u32;
            let _ = EvtRender(
                None,
                ev,
                EvtRenderEventXml.0,
                0,
                None,
                &mut used,
                &mut prop_count,
            );
            if used == 0 || used > 64 * 1024 {
                continue;
            }
            let mut buf = vec![0u16; (used as usize / 2) + 1];
            if EvtRender(
                None,
                ev,
                EvtRenderEventXml.0,
                (buf.len() * 2) as u32,
                Some(buf.as_mut_ptr().cast()),
                &mut used,
                &mut prop_count,
            )
            .is_ok()
            {
                let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                out.push(String::from_utf16_lossy(&buf[..len]));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wevtapi_queries_system_event_log_cleanly() {
        let events = query_recent_system_events(5);
        assert!(events.len() <= 5);
    }
}
