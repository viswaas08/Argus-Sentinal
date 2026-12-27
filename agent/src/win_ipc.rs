#![cfg(target_os = "windows")]

use windows::Win32::Foundation::{BOOL, CloseHandle, HANDLE};
use windows::Win32::Security::{
    CheckTokenMembership, CreateWellKnownSid, GetTokenInformation, RevertToSelf, TokenElevation,
    WinBuiltinAdministratorsSid, PSID, TOKEN_ELEVATION, TOKEN_QUERY,
};
use windows::Win32::System::Pipes::{GetNamedPipeClientProcessId, ImpersonateNamedPipeClient};
use windows::Win32::System::Threading::{
    GetCurrentThread, OpenProcess, OpenProcessToken, OpenThreadToken,
    PROCESS_QUERY_LIMITED_INFORMATION,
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

fn is_token_builtin_admin(token: HANDLE) -> bool {
    // SECURITY_MAX_SID_SIZE is 68 bytes.
    let mut sid_buf = [0u8; 68];
    let mut sid_len = sid_buf.len() as u32;
    let sid = PSID(sid_buf.as_mut_ptr().cast());
    // SAFETY: sid_buf is large enough for any well-known SID and CheckTokenMembership only reads it.
    unsafe {
        if CreateWellKnownSid(WinBuiltinAdministratorsSid, None, sid, &mut sid_len).is_err() {
            return false;
        }
        let mut is_member = BOOL(0);
        if CheckTokenMembership(token, sid, &mut is_member).is_err() {
            return false;
        }
        is_member.as_bool()
    }
}

fn is_token_elevated_or_admin(token: HANDLE, check_membership: bool) -> bool {
    // SAFETY: GetTokenInformation with valid TOKEN_QUERY handle and TOKEN_ELEVATION struct.
    unsafe {
        let mut elevation = TOKEN_ELEVATION::default();
        let mut ret_len = 0u32;
        if GetTokenInformation(
            token,
            TokenElevation,
            Some((&mut elevation as *mut TOKEN_ELEVATION).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
        .is_ok()
            && elevation.TokenIsElevated != 0
        {
            return true;
        }
    }
    if check_membership {
        return is_token_builtin_admin(token);
    }
    false
}

fn is_process_elevated(proc_handle: HANDLE) -> bool {
    // SAFETY: OpenProcessToken & GetTokenInformation with valid HANDLE and TOKEN_ELEVATION struct.
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(proc_handle, TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let _tok_guard = HandleGuard(token);
        is_token_elevated_or_admin(token, false)
    }
}

fn is_pipe_client_elevated_via_impersonation(pipe_handle: HANDLE) -> Option<bool> {
    // SAFETY: ImpersonateNamedPipeClient + OpenThreadToken + RevertToSelf on a live pipe HANDLE,
    // all synchronously on the current thread with RevertToSelf guaranteed before returning.
    unsafe {
        if ImpersonateNamedPipeClient(pipe_handle).is_err() {
            return None;
        }
        let mut token = HANDLE::default();
        let open_res = OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, true, &mut token);
        let _ = RevertToSelf();
        if open_res.is_err() {
            return None;
        }
        let _tok_guard = HandleGuard(token);
        Some(is_token_elevated_or_admin(token, true))
    }
}

pub fn is_pipe_client_elevated(raw_pipe_handle: isize) -> bool {
    let pipe_handle = HANDLE(raw_pipe_handle as *mut core::ffi::c_void);
    if let Some(elevated) = is_pipe_client_elevated_via_impersonation(pipe_handle) {
        return elevated;
    }
    // Fallback to process token query when impersonation is unavailable.
    // SAFETY: GetNamedPipeClientProcessId + OpenProcess on a live named pipe HANDLE.
    unsafe {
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
