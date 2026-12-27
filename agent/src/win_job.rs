#![cfg(target_os = "windows")]

use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::JobObjects::{
    CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub struct ScopedJobObject {
    handle: HANDLE,
}

impl ScopedJobObject {
    pub fn create_kill_on_close() -> Result<Self, String> {
        // SAFETY: CreateJobObjectW + SetInformationJobObject with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE.
        unsafe {
            let handle = CreateJobObjectW(None, PCWSTR::null())
                .map_err(|e| format!("CreateJobObjectW failed: {e}"))?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if let Err(e) = SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) {
                let _ = CloseHandle(handle);
                return Err(format!("SetInformationJobObject failed: {e}"));
            }
            Ok(Self { handle })
        }
    }
}

impl Drop for ScopedJobObject {
    fn drop(&mut self) {
        if !self.handle.is_invalid() {
            // SAFETY: self.handle is owned by ScopedJobObject.
            unsafe {
                let _ = CloseHandle(self.handle);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_closes_kernel32_job_object() {
        let _job = ScopedJobObject::create_kill_on_close().unwrap();
    }
}
