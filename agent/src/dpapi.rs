use thiserror::Error;

#[derive(Debug, Error)]
pub enum DpapiError {
    #[error("DPAPI protection failed: {0}")]
    ProtectFailed(String),
}

#[cfg(windows)]
pub fn protect_bytes(plain: &[u8]) -> Result<Vec<u8>, DpapiError> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_LOCAL_MACHINE, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: `input` points to valid slice `plain` for the duration of the Win32 call,
    // and `output.pbData` is freed with `LocalFree` after copying into a Rust `Vec<u8>`.
    let ok = unsafe {
        CryptProtectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_LOCAL_MACHINE,
            &mut output,
        )
    };
    if ok.is_err() {
        return Err(DpapiError::ProtectFailed(
            "CryptProtectData returned error".into(),
        ));
    }
    // SAFETY: Win32 allocated `output.pbData` of `output.cbData` bytes; we copy and free it immediately.
    let protected = unsafe {
        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let v = slice.to_vec();
        let _ = LocalFree(HLOCAL(output.pbData as _));
        v
    };
    Ok(protected)
}

#[cfg(windows)]
pub fn unprotect_bytes(cipher: &[u8]) -> Result<Vec<u8>, DpapiError> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};

    let input = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: `input` points to valid slice `cipher`; `output.pbData` is copied and freed with `LocalFree`.
    let ok = unsafe { CryptUnprotectData(&input, None, None, None, None, 0, &mut output) };
    if ok.is_err() {
        return Err(DpapiError::ProtectFailed(
            "CryptUnprotectData returned error".into(),
        ));
    }
    // SAFETY: Win32 allocated `output.pbData` of `output.cbData` bytes; we copy and free it immediately.
    let plain = unsafe {
        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let v = slice.to_vec();
        let _ = LocalFree(HLOCAL(output.pbData as _));
        v
    };
    Ok(plain)
}

#[cfg(not(windows))]
pub fn protect_bytes(plain: &[u8]) -> Result<Vec<u8>, DpapiError> {
    Ok(plain.to_vec())
}

#[cfg(not(windows))]
pub fn unprotect_bytes(cipher: &[u8]) -> Result<Vec<u8>, DpapiError> {
    Ok(cipher.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_roundtrip_preserves_token() {
        let secret = b"argus-refresh-token-1234";
        let enc = protect_bytes(secret).unwrap();
        let dec = unprotect_bytes(&enc).unwrap();
        assert_eq!(dec, secret);
    }
}
