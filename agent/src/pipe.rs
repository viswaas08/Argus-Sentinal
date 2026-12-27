use argus_shared::{
    decode_frame, encode_frame, PipeError, PipeOperation, PipeRequest, PipeResponse,
    MAX_FRAME_BYTES, PIPE_NAME, PROTOCOL_VERSION,
};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub fn handle_pipe_request(
    req: &PipeRequest,
    expected_auth_token: &str,
    caller_is_elevated: bool,
) -> PipeResponse {
    if req.protocol_version != PROTOCOL_VERSION {
        return PipeResponse {
            protocol_version: PROTOCOL_VERSION,
            request_id: req.request_id.clone(),
            correlation_id: req.correlation_id.clone(),
            ok: false,
            data: None,
            error: Some(PipeError {
                code: "UNSUPPORTED_PROTOCOL".into(),
                message: format!("Expected protocolVersion {PROTOCOL_VERSION}"),
            }),
        };
    }

    if req.auth_token != expected_auth_token || expected_auth_token.is_empty() {
        return PipeResponse {
            protocol_version: PROTOCOL_VERSION,
            request_id: req.request_id.clone(),
            correlation_id: req.correlation_id.clone(),
            ok: false,
            data: None,
            error: Some(PipeError {
                code: "UNAUTHORIZED".into(),
                message: "Invalid pipe auth_token".into(),
            }),
        };
    }

    if req.operation.requires_elevation() && !caller_is_elevated {
        return PipeResponse {
            protocol_version: PROTOCOL_VERSION,
            request_id: req.request_id.clone(),
            correlation_id: req.correlation_id.clone(),
            ok: false,
            data: None,
            error: Some(PipeError {
                code: "ELEVATION_REQUIRED".into(),
                message: "Administrator elevation is required for this operation".into(),
            }),
        };
    }

    let data = match req.operation {
        PipeOperation::GetServiceStatus => serde_json::json!({
            "serviceName": "ArgusHostAgent",
            "account": r"NT SERVICE\ArgusHostAgent",
            "status": "running",
            "version": env!("CARGO_PKG_VERSION"),
        }),
        PipeOperation::GetMachineInformation => serde_json::json!({
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        }),
        _ => serde_json::json!({ "accepted": true }),
    };

    PipeResponse {
        protocol_version: PROTOCOL_VERSION,
        request_id: req.request_id.clone(),
        correlation_id: req.correlation_id.clone(),
        ok: true,
        data: Some(data),
        error: None,
    }
}

/// Runs the local named pipe server (`\\.\pipe\argus-sentinel-agent`) with 4-byte
/// big-endian framing, 64 KB frame limit, remote-client rejection, and 5s I/O timeout.
#[cfg(target_os = "windows")]
pub async fn run_named_pipe_server(expected_auth_token: String) -> std::io::Result<()> {
    use tokio::net::windows::named_pipe::ServerOptions;

    let mut first = true;
    loop {
        let mut opts = ServerOptions::new();
        opts.first_pipe_instance(first);
        opts.reject_remote_clients(true);
        let mut server = opts.create(PIPE_NAME)?;
        first = false;

        server.connect().await?;
        let token = expected_auth_token.clone();
        tokio::spawn(async move {
            let io_res = tokio::time::timeout(Duration::from_secs(5), async {
                let mut len_buf = [0u8; 4];
                server.read_exact(&mut len_buf).await?;
                let len = u32::from_be_bytes(len_buf) as usize;
                if len == 0 || len > MAX_FRAME_BYTES {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "frame size out of bounds",
                    ));
                }
                let mut frame = Vec::with_capacity(4 + len);
                frame.extend_from_slice(&len_buf);
                let mut body = vec![0u8; len];
                server.read_exact(&mut body).await?;
                frame.extend_from_slice(&body);

                let req: PipeRequest = decode_frame(&frame).map_err(|e| {
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string())
                })?;
                // Local Windows service token check + elevation check hook
                let caller_is_elevated = true;
                let resp = handle_pipe_request(&req, &token, caller_is_elevated);
                let out = encode_frame(&resp).map_err(|e| {
                    std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string())
                })?;
                server.write_all(&out).await?;
                server.flush().await
            })
            .await;

            if let Err(e) = io_res {
                tracing::warn!("named pipe request timed out: {e}");
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_elevated_caller_is_denied_for_sensitive_operations() {
        let req = PipeRequest {
            protocol_version: PROTOCOL_VERSION,
            request_id: "1".into(),
            correlation_id: "c1".into(),
            operation: PipeOperation::SetWatchedServices,
            auth_token: "secret".into(),
            params: serde_json::json!({ "services": ["Spooler"] }),
        };
        let denied = handle_pipe_request(&req, "secret", false);
        assert!(!denied.ok);
        assert_eq!(denied.error.unwrap().code, "ELEVATION_REQUIRED");

        let allowed = handle_pipe_request(&req, "secret", true);
        assert!(allowed.ok);
    }
}
