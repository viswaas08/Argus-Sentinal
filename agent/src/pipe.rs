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
            protocol_version: PROTOCOL_VERSION.to_string(),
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
            protocol_version: PROTOCOL_VERSION.to_string(),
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

    if req.operation == PipeOperation::Unknown {
        return PipeResponse {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: req.request_id.clone(),
            correlation_id: req.correlation_id.clone(),
            ok: false,
            data: None,
            error: Some(PipeError {
                code: "FORBIDDEN_IPC_OP".into(),
                message: "Unknown or forbidden IPC operation".into(),
            }),
        };
    }

    if req.operation.requires_elevation() && !caller_is_elevated {
        return PipeResponse {
            protocol_version: PROTOCOL_VERSION.to_string(),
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
            "ipcReady": true,
            "version": env!("CARGO_PKG_VERSION"),
        }),
        PipeOperation::GetMachineInformation => serde_json::json!({
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        }),
        _ => serde_json::json!({ "accepted": true }),
    };

    PipeResponse {
        protocol_version: PROTOCOL_VERSION.to_string(),
        request_id: req.request_id.clone(),
        correlation_id: req.correlation_id.clone(),
        ok: true,
        data: Some(data),
        error: None,
    }
}

async fn process_pipe_connection<S>(mut stream: S, token: &str) -> std::io::Result<()>
where
    S: AsyncReadExt + AsyncWriteExt + Unpin,
{
    let mut len_buf = [0u8; 4];
    stream.read_exact(&mut len_buf).await?;
    let len = u32::from_be_bytes(len_buf) as usize;
    if len == 0 || len > MAX_FRAME_BYTES {
        let err_resp = PipeResponse {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: String::new(),
            correlation_id: String::new(),
            ok: false,
            data: None,
            error: Some(PipeError {
                code: "FRAME_SIZE_OUT_OF_BOUNDS".into(),
                message: format!("IPC frame length {len} is out of bounds"),
            }),
        };
        if let Ok(out) = encode_frame(&err_resp) {
            let _ = stream.write_all(&out).await;
            let _ = stream.flush().await;
        }
        return Ok(());
    }

    let mut frame = Vec::with_capacity(4 + len);
    frame.extend_from_slice(&len_buf);
    let mut body = vec![0u8; len];
    stream.read_exact(&mut body).await?;
    frame.extend_from_slice(&body);

    let resp = match decode_frame(&frame) {
        Ok(req) => handle_pipe_request(&req, token, true),
        Err(e) => PipeResponse {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: String::new(),
            correlation_id: String::new(),
            ok: false,
            data: None,
            error: Some(PipeError {
                code: "INVALID_REQUEST".into(),
                message: e.to_string(),
            }),
        },
    };

    if let Ok(out) = encode_frame(&resp) {
        stream.write_all(&out).await?;
        stream.flush().await?;
        // Wait briefly for client to drain response before dropping pipe handle
        let mut eof = [0u8; 1];
        let _ = tokio::time::timeout(Duration::from_millis(250), stream.read(&mut eof)).await;
    }
    Ok(())
}

/// Runs the local named pipe server (`\\.\pipe\argus-sentinel-agent`) with 4-byte
/// big-endian framing, 64 KB frame limit, remote-client rejection, and 5s I/O timeout.
#[cfg(target_os = "windows")]
pub async fn run_named_pipe_server(expected_auth_token: String) -> std::io::Result<()> {
    run_named_pipe_server_at(PIPE_NAME.to_string(), expected_auth_token).await
}

#[cfg(target_os = "windows")]
pub async fn run_named_pipe_server_at(
    pipe_name: String,
    expected_auth_token: String,
) -> std::io::Result<()> {
    use tokio::net::windows::named_pipe::ServerOptions;

    let mut first = true;
    loop {
        let mut opts = ServerOptions::new();
        opts.first_pipe_instance(first);
        opts.reject_remote_clients(true);
        let server = opts.create(&pipe_name)?;
        first = false;

        server.connect().await?;
        let token = expected_auth_token.clone();
        tokio::spawn(async move {
            let io_res = tokio::time::timeout(
                Duration::from_secs(5),
                process_pipe_connection(server, &token),
            )
            .await;
            if let Err(e) = io_res {
                tracing::warn!("named pipe request timed out: {e}");
            }
        });
    }
}

/// Runs the local Unix domain socket IPC server (`/run/argus-agent/argus.sock`) on Linux.
#[cfg(target_os = "linux")]
pub async fn run_unix_socket_server(
    socket_path: String,
    expected_auth_token: String,
) -> std::io::Result<()> {
    use tokio::net::UnixListener;
    if let Some(parent) = std::path::Path::new(&socket_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::remove_file(&socket_path);
    let listener = UnixListener::bind(&socket_path)?;
    loop {
        let (stream, _) = listener.accept().await?;
        let token = expected_auth_token.clone();
        tokio::spawn(async move {
            let _ = tokio::time::timeout(
                Duration::from_secs(5),
                process_pipe_connection(stream, &token),
            )
            .await;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_elevated_caller_is_denied_for_sensitive_operations() {
        let req = PipeRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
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

    #[cfg(target_os = "windows")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn named_pipe_handles_100_sequential_handshakes_and_malformed_requests_without_eof() {
        use std::io::{Read, Write};

        let pipe = format!(r"\\.\pipe\argus-sentinel-test-{}", std::process::id());
        let pipe_srv = pipe.clone();
        let handle = tokio::spawn(async move {
            let _ = run_named_pipe_server_at(pipe_srv, "tok-123".into()).await;
        });
        tokio::time::sleep(Duration::from_millis(50)).await;

        for i in 0..100 {
            let mut client = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&pipe)
                .unwrap();
            let req = serde_json::json!({
                "protocolVersion": "1.0",
                "requestId": format!("req-{i}"),
                "correlationId": "corr-stress",
                "operation": "get_service_status",
                "auth_token": "tok-123",
                "params": {}
            })
            .to_string();
            let len = (req.len() as u32).to_be_bytes();
            client.write_all(&len).unwrap();
            client.write_all(req.as_bytes()).unwrap();
            client.flush().unwrap();

            let mut hdr = [0u8; 4];
            client.read_exact(&mut hdr).unwrap();
            let rlen = u32::from_be_bytes(hdr) as usize;
            let mut body = vec![0u8; rlen];
            client.read_exact(&mut body).unwrap();
            let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(parsed["ok"], true);
            assert_eq!(parsed["protocolVersion"], "1.0");
        }

        // Malformed request must return a structured JSON error rather than UNEXPECTED_EOF
        let mut bad_client = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe)
            .unwrap();
        let bad = b"{not-json";
        bad_client
            .write_all(&(bad.len() as u32).to_be_bytes())
            .unwrap();
        bad_client.write_all(bad).unwrap();
        bad_client.flush().unwrap();
        let mut hdr = [0u8; 4];
        bad_client.read_exact(&mut hdr).unwrap();
        let rlen = u32::from_be_bytes(hdr) as usize;
        let mut body = vec![0u8; rlen];
        bad_client.read_exact(&mut body).unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["ok"], false);

        handle.abort();
    }
}
