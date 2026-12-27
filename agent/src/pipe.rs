use crate::dpapi;
use crate::monitors::{collect_hardware_and_processes, query_watched_services};
use crate::queue::AgentStore;
use crate::storage::LocalDatabase;
use argus_shared::{
    decode_frame, encode_frame, PipeError, PipeOperation, PipeRequest, PipeResponse,
    MAX_FRAME_BYTES, PIPE_NAME, PROTOCOL_VERSION,
};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedIdentity {
    pub org_id: String,
    pub agent_id: String,
    pub backend_url: String,
    pub watched_services: Vec<String>,
}

pub fn load_identity(data_dir: &Path) -> Option<PersistedIdentity> {
    let raw = std::fs::read_to_string(data_dir.join("identity.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_identity(data_dir: &Path, id: &PersistedIdentity) -> std::io::Result<()> {
    let _ = std::fs::create_dir_all(data_dir);
    let json = serde_json::to_string_pretty(id).unwrap_or_else(|_| "{}".to_string());
    std::fs::write(data_dir.join("identity.json"), json)
}

pub fn discover_local_services(limit: usize) -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        crate::win_scm::enumerate_win32_services(limit)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let out = std::process::Command::new("systemctl")
            .args(["list-units", "--type=service", "--no-pager", "--plain"])
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            return text
                .lines()
                .filter_map(|l| l.split_whitespace().next())
                .filter(|s| s.ends_with(".service"))
                .take(limit)
                .map(|s| s.to_string())
                .collect();
        }
        Vec::new()
    }
}

pub fn handle_pipe_request(
    req: &PipeRequest,
    expected_auth_token: &str,
    caller_is_elevated: bool,
    data_dir: &Path,
    ipc_ready: bool,
) -> PipeResponse {
    let make_err = |code: &str, message: String| PipeResponse {
        protocol_version: PROTOCOL_VERSION.to_string(),
        request_id: req.request_id.clone(),
        correlation_id: req.correlation_id.clone(),
        ok: false,
        data: None,
        error: Some(PipeError {
            code: code.to_string(),
            message,
        }),
    };

    if req.protocol_version != PROTOCOL_VERSION {
        return make_err(
            "UNSUPPORTED_PROTOCOL",
            format!("Expected protocolVersion {PROTOCOL_VERSION}"),
        );
    }

    if req.auth_token != expected_auth_token || expected_auth_token.is_empty() {
        return make_err("UNAUTHORIZED", "Invalid pipe auth_token".into());
    }

    if req.operation == PipeOperation::Unknown {
        return make_err(
            "FORBIDDEN_IPC_OP",
            "Unknown or forbidden IPC operation".into(),
        );
    }

    if req.operation.requires_elevation() && !caller_is_elevated {
        return make_err(
            "ELEVATION_REQUIRED",
            "Administrator elevation is required for this operation".into(),
        );
    }

    let data = match req.operation {
        PipeOperation::GetServiceStatus => {
            let identity = load_identity(data_dir);
            serde_json::json!({
                "serviceName": "ArgusHostAgent",
                "account": r"NT SERVICE\ArgusHostAgent",
                "status": "running",
                "ipcReady": ipc_ready,
                "enrolled": identity.is_some(),
                "agentId": identity.as_ref().map(|i| i.agent_id.clone()),
                "orgId": identity.as_ref().map(|i| i.org_id.clone()),
                "version": env!("CARGO_PKG_VERSION"),
            })
        }
        PipeOperation::GetMachineInformation => {
            let (hw, _) = collect_hardware_and_processes(1);
            serde_json::json!({
                "hostname": hw.hostname,
                "os": hw.os_name,
                "osVersion": hw.os_version,
                "arch": hw.arch,
                "uptimeSecs": hw.uptime_secs,
                "totalMemoryBytes": hw.total_memory_bytes,
            })
        }
        PipeOperation::GetRegistrationStatus => {
            let identity = load_identity(data_dir);
            let has_creds = data_dir.join("credentials.dpapi").is_file();
            serde_json::json!({
                "registered": identity.is_some() && has_creds,
                "orgId": identity.as_ref().map(|i| i.org_id.clone()),
                "agentId": identity.as_ref().map(|i| i.agent_id.clone()),
                "backendUrl": identity.as_ref().map(|i| i.backend_url.clone()),
                "watchedServices": identity.as_ref().map(|i| i.watched_services.clone()).unwrap_or_default(),
            })
        }
        PipeOperation::DiscoverServices => {
            let services = discover_local_services(100);
            serde_json::json!({ "services": services })
        }
        PipeOperation::SetWatchedServices => {
            let services: Vec<String> = req
                .params
                .get("services")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let mut id = load_identity(data_dir).unwrap_or_default();
            id.watched_services = services.clone();
            if let Err(e) = save_identity(data_dir, &id) {
                return make_err(
                    "STORAGE_ERROR",
                    format!("Failed to persist watched services: {e}"),
                );
            }
            serde_json::json!({ "ok": true, "watchedServices": services })
        }
        PipeOperation::RunChecks => {
            let (hw, _) = collect_hardware_and_processes(5);
            let id = load_identity(data_dir);
            let svcs = id
                .as_ref()
                .map(|i| query_watched_services(&i.watched_services))
                .unwrap_or_default();
            let queue_len = AgentStore::open(&data_dir.join("queue.db"), 500)
                .and_then(|s| s.queue_len())
                .unwrap_or(0);
            serde_json::json!({
                "ok": true,
                "ipcReady": ipc_ready,
                "enrolled": id.is_some(),
                "cpuPercent": hw.cpu_percent,
                "memoryPercent": hw.memory_percent,
                "queueSize": queue_len,
                "watchedServices": svcs,
            })
        }
        PipeOperation::GetLiveTelemetry => {
            let (hw, procs) = crate::monitors::collect_hardware_and_processes(15);
            let hung_apps = crate::monitors::detect_hung_windows(&procs);
            let id = load_identity(data_dir);
            let agent_id = id
                .as_ref()
                .map(|i| i.agent_id.clone())
                .unwrap_or_else(|| "local-host".to_string());
            let svcs = id
                .as_ref()
                .map(|i| query_watched_services(&i.watched_services))
                .unwrap_or_default();
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let mut assessment = crate::intelligence::evaluate_local_intelligence(
                &agent_id, &hw, &svcs, &[], None, now,
            );
            let proc_incidents = crate::intelligence::evaluate_process_and_hung_apps(
                &agent_id,
                &procs,
                &hung_apps,
                hw.total_memory_bytes,
                now,
            );
            assessment.detected_incidents.extend(proc_incidents);
            let local_incidents: Vec<serde_json::Value> = assessment
                .detected_incidents
                .iter()
                .map(|inc| {
                    serde_json::json!({
                        "fingerprint": inc.fingerprint,
                        "incidentType": inc.incident_type,
                        "target": inc.target,
                        "severity": inc.severity,
                        "status": inc.status,
                        "evidence": inc.evidence_json,
                        "automatedResolution": crate::intelligence::automated_resolution_note(
                            &inc.incident_type,
                            &inc.target
                        ),
                    })
                })
                .collect();
            serde_json::json!({
                "enrolled": id.is_some(),
                "hardware": hw,
                "topProcesses": procs,
                "hungApps": hung_apps,
                "watchedServices": svcs,
                "localIncidents": local_incidents,
            })
        }
        PipeOperation::GetDiagnostics | PipeOperation::GetAgentDiagnostics => {
            let queue_len = AgentStore::open(&data_dir.join("queue.db"), 500)
                .and_then(|s| s.queue_len())
                .unwrap_or(0);
            let schema_ver = LocalDatabase::open(&data_dir.join("argus_local.db"), 2000, 5000)
                .and_then(|d| d.schema_version())
                .unwrap_or(0);
            serde_json::json!({
                "dataDir": data_dir,
                "ipcReady": ipc_ready,
                "queueSize": queue_len,
                "localSchemaVersion": schema_ver,
                "identity": load_identity(data_dir),
            })
        }
        PipeOperation::RequestSafeServiceRestart => {
            let id = load_identity(data_dir);
            serde_json::json!({
                "reloaded": true,
                "watchedServices": id.map(|i| i.watched_services).unwrap_or_default(),
            })
        }
        PipeOperation::Unenroll => {
            let _ = std::fs::remove_file(data_dir.join("identity.json"));
            let _ = std::fs::remove_file(data_dir.join("credentials.dpapi"));
            serde_json::json!({ "unenrolled": true })
        }
        PipeOperation::ClaimEnrollment => match claim_enrollment_blocking(req, data_dir) {
            Ok(val) => val,
            Err((code, msg)) => return make_err(&code, msg),
        },
        PipeOperation::CheckUpdates | PipeOperation::DisconnectIntegration => {
            return make_err(
                "NOT_IMPLEMENTED",
                "Operation is not implemented in this agent version.".into(),
            );
        }
        PipeOperation::Unknown => {
            return make_err(
                "FORBIDDEN_IPC_OP",
                "Unknown or forbidden IPC operation".into(),
            );
        }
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

fn claim_enrollment_blocking(
    req: &PipeRequest,
    data_dir: &Path,
) -> Result<serde_json::Value, (String, String)> {
    let code = req
        .params
        .get("code")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            (
                "VALIDATION_ERROR".to_string(),
                "Missing enrollment code".to_string(),
            )
        })?;

    let backend_url = req
        .params
        .get("backendUrl")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::env::var("ARGUS_BACKEND_URL")
                .ok()
                .filter(|s| !s.is_empty())
        })
        .ok_or_else(|| {
            (
                "CONFIG_ERROR".to_string(),
                "Backend URL is required to claim enrollment".to_string(),
            )
        })?;

    let decoded_bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(code)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(code))
        .map_err(|_| {
            (
                "INVALID_CODE".to_string(),
                "Enrollment code is not valid base64url".to_string(),
            )
        })?;
    let payload: serde_json::Value = serde_json::from_slice(&decoded_bytes).map_err(|_| {
        (
            "INVALID_CODE".to_string(),
            "Enrollment code payload is malformed JSON".to_string(),
        )
    })?;

    let org_id = payload
        .get("orgId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            (
                "INVALID_CODE".to_string(),
                "Enrollment code missing orgId".to_string(),
            )
        })?
        .to_string();
    let _enrollment_id = payload
        .get("enrollmentId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            (
                "INVALID_CODE".to_string(),
                "Enrollment code missing enrollmentId".to_string(),
            )
        })?
        .to_string();
    let _token = payload
        .get("token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            (
                "INVALID_CODE".to_string(),
                "Enrollment code missing token".to_string(),
            )
        })?
        .to_string();

    let (hw, _) = collect_hardware_and_processes(1);
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| ("HTTP_ERROR".to_string(), e.to_string()))?;

    let resp = client
        .post(format!("{backend_url}/api/v1/agents/claim"))
        .json(&serde_json::json!({
            "code": code,
            "hostname": hw.hostname,
            "osVersion": format!("{} {}", hw.os_name, hw.os_version),
            "agentVersion": env!("CARGO_PKG_VERSION"),
        }))
        .send()
        .map_err(|e| {
            (
                "CLOUD_UNREACHABLE".to_string(),
                format!("Backend claim failed: {e}"),
            )
        })?;

    let status = resp.status();
    let body: serde_json::Value = resp.json().unwrap_or_else(|_| serde_json::json!({}));

    if !status.is_success() {
        let code = body
            .pointer("/error/code")
            .and_then(|v| v.as_str())
            .unwrap_or("CLAIM_FAILED")
            .to_string();
        let msg = body
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("Enrollment claim rejected by backend")
            .to_string();
        return Err((code, msg));
    }

    let agent_id = body
        .get("agentId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            (
                "INVALID_RESPONSE".to_string(),
                "Backend response missing agentId".to_string(),
            )
        })?
        .to_string();
    let custom_token = body
        .get("agentToken")
        .or_else(|| body.get("customToken"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            (
                "INVALID_RESPONSE".to_string(),
                "Backend response missing agentToken/customToken".to_string(),
            )
        })?;

    let protected = dpapi::protect_bytes(custom_token.as_bytes())
        .map_err(|e| ("CREDENTIAL_ERROR".to_string(), e.to_string()))?;
    let _ = std::fs::create_dir_all(data_dir);
    std::fs::write(data_dir.join("credentials.dpapi"), protected)
        .map_err(|e| ("STORAGE_ERROR".to_string(), e.to_string()))?;

    save_identity(
        data_dir,
        &PersistedIdentity {
            org_id: org_id.clone(),
            agent_id: agent_id.clone(),
            backend_url,
            watched_services: Vec::new(),
        },
    )
    .map_err(|e| ("STORAGE_ERROR".to_string(), e.to_string()))?;

    Ok(serde_json::json!({
        "claimed": true,
        "orgId": org_id,
        "agentId": agent_id,
    }))
}

async fn process_pipe_connection<S>(
    mut stream: S,
    token: String,
    data_dir: PathBuf,
    ipc_ready: Arc<AtomicBool>,
    caller_is_elevated: bool,
    windows_pipe_handle: Option<isize>,
) -> std::io::Result<()>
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

    #[cfg(target_os = "windows")]
    let caller_is_elevated = match windows_pipe_handle {
        Some(h) => crate::win_ipc::is_pipe_client_elevated(h),
        None => caller_is_elevated,
    };
    #[cfg(not(target_os = "windows"))]
    let _ = windows_pipe_handle;

    let ready_now = ipc_ready.load(Ordering::SeqCst);
    let resp = match decode_frame(&frame) {
        Ok(req) => {
            let dir = data_dir.clone();
            let tok = token.clone();
            tokio::task::spawn_blocking(move || {
                handle_pipe_request(&req, &tok, caller_is_elevated, &dir, ready_now)
            })
            .await
            .unwrap_or_else(|e| PipeResponse {
                protocol_version: PROTOCOL_VERSION.to_string(),
                request_id: String::new(),
                correlation_id: String::new(),
                ok: false,
                data: None,
                error: Some(PipeError {
                    code: "INTERNAL_ERROR".into(),
                    message: e.to_string(),
                }),
            })
        }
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
        let mut eof = [0u8; 1];
        let _ = tokio::time::timeout(Duration::from_millis(250), stream.read(&mut eof)).await;
    }
    Ok(())
}

/// Runs the local named pipe server (`\\.\pipe\argus-sentinel-agent`) with 4-byte
/// big-endian framing, 64 KB frame limit, remote-client rejection, and 5s I/O timeout.
#[cfg(target_os = "windows")]
pub async fn run_named_pipe_server(
    expected_auth_token: String,
    data_dir: PathBuf,
    ipc_ready: Arc<AtomicBool>,
) -> std::io::Result<()> {
    run_named_pipe_server_at(
        PIPE_NAME.to_string(),
        expected_auth_token,
        data_dir,
        ipc_ready,
    )
    .await
}

#[cfg(target_os = "windows")]
pub async fn run_named_pipe_server_at(
    pipe_name: String,
    expected_auth_token: String,
    data_dir: PathBuf,
    ipc_ready: Arc<AtomicBool>,
) -> std::io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use tokio::net::windows::named_pipe::ServerOptions;

    let mut first = true;
    loop {
        let mut opts = ServerOptions::new();
        opts.first_pipe_instance(first);
        opts.reject_remote_clients(true);
        let server = opts.create(&pipe_name)?;
        first = false;
        ipc_ready.store(true, Ordering::SeqCst);

        server.connect().await?;
        let raw_handle = server.as_raw_handle() as isize;
        let token = expected_auth_token.clone();
        let dir = data_dir.clone();
        let ready = Arc::clone(&ipc_ready);
        tokio::spawn(async move {
            let io_res = tokio::time::timeout(
                Duration::from_secs(5),
                process_pipe_connection(server, token, dir, ready, false, Some(raw_handle)),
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
    data_dir: PathBuf,
    ipc_ready: Arc<AtomicBool>,
) -> std::io::Result<()> {
    use tokio::net::UnixListener;
    if let Some(parent) = Path::new(&socket_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::remove_file(&socket_path);
    let listener = UnixListener::bind(&socket_path)?;
    ipc_ready.store(true, Ordering::SeqCst);
    loop {
        let (stream, _) = listener.accept().await?;
        let caller_elevated = stream.peer_cred().map(|c| c.uid() == 0).unwrap_or(false);
        let token = expected_auth_token.clone();
        let dir = data_dir.clone();
        let ready = Arc::clone(&ipc_ready);
        tokio::spawn(async move {
            let _ = tokio::time::timeout(
                Duration::from_secs(5),
                process_pipe_connection(stream, token, dir, ready, caller_elevated, None),
            )
            .await;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_elevated_caller_is_denied_and_unimplemented_returns_explicit_error() {
        let dir = std::env::temp_dir().join(format!("argus_pipe_unit_{}", std::process::id()));
        let req = PipeRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: "1".into(),
            correlation_id: "c1".into(),
            operation: PipeOperation::SetWatchedServices,
            auth_token: "secret".into(),
            params: serde_json::json!({ "services": ["Spooler"] }),
        };
        let denied = handle_pipe_request(&req, "secret", false, &dir, true);
        assert!(!denied.ok);
        assert_eq!(denied.error.unwrap().code, "ELEVATION_REQUIRED");

        let allowed = handle_pipe_request(&req, "secret", true, &dir, true);
        assert!(allowed.ok);

        let reg_req = PipeRequest {
            operation: PipeOperation::GetRegistrationStatus,
            ..req.clone()
        };
        let reg_res = handle_pipe_request(&reg_req, "secret", true, &dir, true);
        assert!(reg_res.ok);
        assert_eq!(reg_res.data.unwrap()["registered"], false);

        let unimpl_req = PipeRequest {
            operation: PipeOperation::CheckUpdates,
            ..req
        };
        let unimpl_res = handle_pipe_request(&unimpl_req, "secret", true, &dir, true);
        assert!(!unimpl_res.ok);
        assert_eq!(unimpl_res.error.unwrap().code, "NOT_IMPLEMENTED");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "windows")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn named_pipe_handles_100_sequential_handshakes_and_malformed_requests_without_eof() {
        use std::io::{Read, Write};

        let pipe = format!(r"\\.\pipe\argus-sentinel-test-{}", std::process::id());
        let pipe_srv = pipe.clone();
        let dir = std::env::temp_dir().join(format!("argus_pipe_stress_{}", std::process::id()));
        let ready = Arc::new(AtomicBool::new(false));
        let ready_srv = Arc::clone(&ready);
        let handle = tokio::spawn(async move {
            let _ = run_named_pipe_server_at(pipe_srv, "tok-123".into(), dir, ready_srv).await;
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
            assert_eq!(parsed["data"]["ipcReady"], true);
        }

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

    #[cfg(target_os = "windows")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn named_pipe_impersonation_checks_elevation_accurately() {
        use std::io::{Read, Write};

        let pipe = format!(r"\\.\pipe\argus-sentinel-elev-test-{}", std::process::id());
        let pipe_srv = pipe.clone();
        let dir = std::env::temp_dir().join(format!("argus_pipe_elev_{}", std::process::id()));
        let ready = Arc::new(AtomicBool::new(false));
        let ready_srv = Arc::clone(&ready);
        let handle = tokio::spawn(async move {
            let _ = run_named_pipe_server_at(pipe_srv, "tok-elev".into(), dir, ready_srv).await;
        });
        tokio::time::sleep(Duration::from_millis(50)).await;

        let mut client = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe)
            .unwrap();
        let req = serde_json::json!({
            "protocolVersion": "1.0",
            "requestId": "req-elev-1",
            "correlationId": "corr-elev",
            "operation": "set_watched_services",
            "auth_token": "tok-elev",
            "params": { "services": ["Spooler"] }
        })
        .to_string();
        client
            .write_all(&(req.len() as u32).to_be_bytes())
            .unwrap();
        client.write_all(req.as_bytes()).unwrap();
        client.flush().unwrap();

        let mut hdr = [0u8; 4];
        client.read_exact(&mut hdr).unwrap();
        let rlen = u32::from_be_bytes(hdr) as usize;
        let mut body = vec![0u8; rlen];
        client.read_exact(&mut body).unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap();

        if crate::win_ipc::is_current_process_elevated() {
            assert_eq!(parsed["ok"], true, "expected elevated pipe client to succeed: {parsed}");
        } else {
            assert_eq!(parsed["ok"], false);
            assert_eq!(parsed["error"]["code"], "ELEVATION_REQUIRED");
        }

        handle.abort();
        let _ = std::fs::remove_dir_all(
            std::env::temp_dir().join(format!("argus_pipe_elev_{}", std::process::id())),
        );
    }
}
