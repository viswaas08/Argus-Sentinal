#![cfg(target_os = "windows")]

use windows::core::PCWSTR;
use windows::Win32::Foundation::GetLastError;
use windows::Win32::System::Services::{
    CloseServiceHandle, ControlService, EnumServicesStatusExW, OpenSCManagerW, OpenServiceW,
    QueryServiceStatusEx, StartServiceW, ENUM_SERVICE_STATUS_PROCESSW, SC_ENUM_PROCESS_INFO,
    SC_HANDLE, SC_MANAGER_CONNECT, SC_MANAGER_ENUMERATE_SERVICE, SC_STATUS_PROCESS_INFO,
    SERVICE_CONTROL_STOP, SERVICE_PAUSED, SERVICE_PAUSE_PENDING, SERVICE_QUERY_STATUS,
    SERVICE_RUNNING, SERVICE_START, SERVICE_START_PENDING, SERVICE_STATE_ALL, SERVICE_STATUS,
    SERVICE_STATUS_PROCESS, SERVICE_STOP, SERVICE_STOPPED, SERVICE_STOP_PENDING, SERVICE_WIN32,
};

struct ScHandleGuard(SC_HANDLE);

impl Drop for ScHandleGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: self.0 is a valid SC_HANDLE owned by this guard.
            unsafe {
                let _ = CloseServiceHandle(self.0);
            }
        }
    }
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn query_service_state(name: &str) -> Result<String, String> {
    // SAFETY: Win32 advapi32.dll OpenSCManagerW / OpenServiceW / QueryServiceStatusEx with valid handles and buffer size.
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT)
            .map_err(|e| format!("OpenSCManagerW failed: {e}"))?;
        let _scm_guard = ScHandleGuard(scm);

        let wname = to_wide(name);
        let svc = OpenServiceW(scm, PCWSTR(wname.as_ptr()), SERVICE_QUERY_STATUS)
            .map_err(|e| format!("OpenServiceW('{name}') failed: {e}"))?;
        let _svc_guard = ScHandleGuard(svc);

        let mut ssp = SERVICE_STATUS_PROCESS::default();
        let mut needed: u32 = 0;
        let buf = std::slice::from_raw_parts_mut(
            (&mut ssp as *mut SERVICE_STATUS_PROCESS).cast::<u8>(),
            std::mem::size_of::<SERVICE_STATUS_PROCESS>(),
        );
        QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, Some(buf), &mut needed)
            .map_err(|e| format!("QueryServiceStatusEx('{name}') failed: {e}"))?;

        let state = match ssp.dwCurrentState {
            SERVICE_RUNNING => "RUNNING",
            SERVICE_STOPPED => "STOPPED",
            SERVICE_START_PENDING => "START_PENDING",
            SERVICE_STOP_PENDING => "STOP_PENDING",
            SERVICE_PAUSED | SERVICE_PAUSE_PENDING => "PAUSED",
            _ => "UNKNOWN",
        };
        Ok(state.to_string())
    }
}

pub fn stop_service(name: &str) -> Result<(), String> {
    // SAFETY: Win32 advapi32.dll ControlService(SERVICE_CONTROL_STOP) on an open SC_HANDLE.
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT)
            .map_err(|e| format!("OpenSCManagerW failed: {e}"))?;
        let _scm_guard = ScHandleGuard(scm);

        let wname = to_wide(name);
        let svc = OpenServiceW(
            scm,
            PCWSTR(wname.as_ptr()),
            SERVICE_STOP | SERVICE_QUERY_STATUS,
        )
        .map_err(|e| format!("OpenServiceW('{name}') failed: {e}"))?;
        let _svc_guard = ScHandleGuard(svc);

        let mut status = SERVICE_STATUS::default();
        if let Err(e) = ControlService(svc, SERVICE_CONTROL_STOP, &mut status) {
            let code = GetLastError().0;
            // ERROR_SERVICE_NOT_ACTIVE (1062) means already stopped
            if code != 1062 {
                return Err(format!(
                    "ControlService STOP '{name}' failed (win32={code}): {e}"
                ));
            }
        }
        Ok(())
    }
}

pub fn start_service(name: &str) -> Result<(), String> {
    // SAFETY: Win32 advapi32.dll StartServiceW on an open SC_HANDLE.
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT)
            .map_err(|e| format!("OpenSCManagerW failed: {e}"))?;
        let _scm_guard = ScHandleGuard(scm);

        let wname = to_wide(name);
        let svc = OpenServiceW(
            scm,
            PCWSTR(wname.as_ptr()),
            SERVICE_START | SERVICE_QUERY_STATUS,
        )
        .map_err(|e| format!("OpenServiceW('{name}') failed: {e}"))?;
        let _svc_guard = ScHandleGuard(svc);

        if let Err(e) = StartServiceW(svc, None) {
            let code = GetLastError().0;
            // ERROR_SERVICE_ALREADY_RUNNING (1056)
            if code != 1056 {
                return Err(format!("StartServiceW '{name}' failed (win32={code}): {e}"));
            }
        }
        Ok(())
    }
}

pub fn enumerate_win32_services(limit: usize) -> Vec<String> {
    // SAFETY: Win32 advapi32.dll EnumServicesStatusExW two-pass buffer query.
    unsafe {
        let Ok(scm) = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ENUMERATE_SERVICE)
        else {
            return Vec::new();
        };
        let _scm_guard = ScHandleGuard(scm);

        let mut bytes_needed: u32 = 0;
        let mut services_returned: u32 = 0;
        let mut resume_handle: u32 = 0;
        let _ = EnumServicesStatusExW(
            scm,
            SC_ENUM_PROCESS_INFO,
            SERVICE_WIN32,
            SERVICE_STATE_ALL,
            None,
            &mut bytes_needed,
            &mut services_returned,
            Some(&mut resume_handle),
            PCWSTR::null(),
        );
        if bytes_needed == 0 {
            return Vec::new();
        }
        let mut buf = vec![0u8; bytes_needed as usize];
        if EnumServicesStatusExW(
            scm,
            SC_ENUM_PROCESS_INFO,
            SERVICE_WIN32,
            SERVICE_STATE_ALL,
            Some(&mut buf),
            &mut bytes_needed,
            &mut services_returned,
            Some(&mut resume_handle),
            PCWSTR::null(),
        )
        .is_err()
        {
            return Vec::new();
        }

        let entries = std::slice::from_raw_parts(
            buf.as_ptr().cast::<ENUM_SERVICE_STATUS_PROCESSW>(),
            services_returned as usize,
        );
        entries
            .iter()
            .filter_map(|e| e.lpServiceName.to_string().ok())
            .take(limit)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_advapi32_queries_and_enumerates_windows_services() {
        let services = enumerate_win32_services(25);
        assert!(!services.is_empty());
        let state = query_service_state("EventLog").unwrap();
        assert_eq!(state, "RUNNING");
    }
}
