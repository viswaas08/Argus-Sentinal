#![cfg(target_os = "windows")]

use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Pipes::GetNamedPipeClientProcessId;
use windows::Win32::System::Threading::{
    OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};

struct HandleGuard(HANDLE);

impl Drop for HandleGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: self.0 is an owned Win32 HANDLE.
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn is_process_elevated(proc_handle: HANDLE) -> bool {
    // SAFETY: OpenProcessToken & GetTokenInformation with valid HANDLE and TOKEN_ELEVATION struct.
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(proc_handle, TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let _tok_guard = HandleGuard(token);

        let mut elevation = TOKEN_ELEVATION::default();
        let mut ret_len = 0u32;
        if GetTokenInformation(
            token,
            TokenElevation,
            Some((&mut elevation as *mut TOKEN_ELEVATION).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
        .is_err()
        {
            return false;
        }
        elevation.TokenIsElevated != 0
    }
}

pub fn is_pipe_client_elevated(raw_pipe_handle: isize) -> bool {
    // SAFETY: GetNamedPipeClientProcessId + OpenProcess on a live named pipe HANDLE.
    unsafe {
        let pipe_handle = HANDLE(raw_pipe_handle as *mut core::ffi::c_void);
        let mut pid: u32 = 0;
        if GetNamedPipeClientProcessId(pipe_handle, &mut pid).is_err() || pid == 0 {
            return false;
        }
        let Ok(proc_handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let _proc_guard = HandleGuard(proc_handle);
        is_process_elevated(proc_handle)
    }
}

#[cfg(test)]
pub fn is_current_process_elevated() -> bool {
    // SAFETY: GetCurrentProcess returns a valid pseudo-handle.
    unsafe { is_process_elevated(windows::Win32::System::Threading::GetCurrentProcess()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queries_current_process_elevation_via_advapi32() {
        let _elevated: bool = is_current_process_elevated();
    }
}
