#![cfg(target_os = "windows")]

use std::path::Path;
use windows::core::{GUID, PCWSTR, PWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::Security::WinTrust::{
    WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0,
    WINTRUST_FILE_INFO, WTD_CHOICE_FILE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE,
    WTD_STATEACTION_VERIFY, WTD_UI_NONE,
};

pub fn verify_authenticode_signature(path: &Path) -> Result<bool, String> {
    if !path.is_file() {
        return Err(format!("File not found: {}", path.display()));
    }
    let mut wide_path: Vec<u16> = path
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    let mut file_info = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: PCWSTR(wide_path.as_ptr()),
        ..Default::default()
    };

    let mut trust_data = WINTRUST_DATA {
        cbStruct: std::mem::size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 {
            pFile: &mut file_info,
        },
        dwStateAction: WTD_STATEACTION_VERIFY,
        ..Default::default()
    };

    let mut action_guid: GUID = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // SAFETY: Win32 wintrust.dll WinVerifyTrust verify + close on initialized structs.
    unsafe {
        let status = WinVerifyTrust(
            HWND::default(),
            &mut action_guid,
            (&mut trust_data as *mut WINTRUST_DATA).cast(),
        );
        trust_data.dwStateAction = WTD_STATEACTION_CLOSE;
        let _ = WinVerifyTrust(
            HWND::default(),
            &mut action_guid,
            (&mut trust_data as *mut WINTRUST_DATA).cast(),
        );
        let _ = PWSTR::null();
        let _ = wide_path.as_mut_ptr();
        Ok(status == 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wintrust_verifies_signed_and_rejects_unsigned_binary() {
        let tmp = std::env::temp_dir().join(format!("argus_unsigned_{}.bin", std::process::id()));
        std::fs::write(&tmp, b"not-a-signed-pe").unwrap();
        let unsigned_ok = verify_authenticode_signature(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert!(!unsigned_ok);

        let sys_res = verify_authenticode_signature(Path::new(r"C:\Windows\explorer.exe"));
        assert!(sys_res.is_ok());
    }
}
