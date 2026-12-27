mod dpapi;
mod executor;
mod intelligence;
mod monitors;
mod pipe;
mod queue;
mod storage;
mod sync;
#[cfg(target_os = "windows")]
mod win_events;
#[cfg(target_os = "windows")]
mod win_ipc;
#[cfg(target_os = "windows")]
mod win_job;
#[cfg(target_os = "windows")]
mod win_perf;
#[cfg(target_os = "windows")]
mod win_scm;
#[cfg(target_os = "windows")]
mod win_trust;

use argus_shared::{RemoteCommand, TelemetryReading};
use executor::{execute_restart_command, WindowsScController};
use intelligence::{
    default_capabilities, evaluate_local_intelligence, evaluate_process_and_hung_apps,
};
use monitors::{
    check_tcp_endpoint, collect_hardware_and_processes, detect_hung_windows, query_watched_services,
};
use queue::AgentStore;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::Duration;
use storage::LocalDatabase;
use sync::{backoff_with_jitter, SyncScheduleConfig};

#[cfg(target_os = "windows")]
use windows_service::{
    define_windows_service,
    service::{
        ServiceControl, ServiceControlAccept, ServiceExitCode, ServiceState, ServiceStatus,
        ServiceType,
    },
    service_control_handler::{self, ServiceControlHandlerResult},
    service_dispatcher,
};

const SERVICE_NAME: &str = "ArgusHostAgent";

fn default_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        PathBuf::from(r"C:\ProgramData\ArgusSentinel")
    }
    #[cfg(not(target_os = "windows"))]
    {
        PathBuf::from("/var/lib/argus-agent")
    }
}

fn default_ipc_token_path(data_dir: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        data_dir.join("ipc_token")
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = data_dir;
        PathBuf::from("/etc/argus-agent/ipc_token")
    }
}

fn load_or_create_ipc_token(data_dir: &Path) -> String {
    let token_path = default_ipc_token_path(data_dir);
    if let Ok(existing) = std::fs::read_to_string(&token_path) {
        let trimmed = existing.trim().to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    if let Some(parent) = token_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::create_dir_all(data_dir);
    let generated = format!(
        "argus-ipc-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let _ = std::fs::write(&token_path, &generated);
    generated
}

fn load_protected_backend_token(data_dir: &Path) -> Option<String> {
    let cred_path = data_dir.join("credentials.dpapi");
    let raw = std::fs::read(&cred_path).ok()?;
    let plain = dpapi::unprotect_bytes(&raw).ok()?;
    String::from_utf8(plain).ok()
}

#[allow(dead_code)]
fn save_protected_backend_token(data_dir: &Path, token: &str) -> Result<(), String> {
    let _ = std::fs::create_dir_all(data_dir);
    let cipher = dpapi::protect_bytes(token.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::write(data_dir.join("credentials.dpapi"), cipher).map_err(|e| e.to_string())
}

fn epoch_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

async fn run_agent_runtime(mut shutdown_rx: tokio::sync::watch::Receiver<bool>) {
    let data_dir = default_data_dir();
    let ipc_token = load_or_create_ipc_token(&data_dir);
    let sync_cfg = SyncScheduleConfig::default();
    let ipc_ready = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let mut inventory_sent = false;
    let mut last_procs: Vec<monitors::ProcessSnapshot> = Vec::new();
    let mut last_hung: Vec<monitors::HungAppSnapshot> = Vec::new();
    let mut last_svcs: Vec<monitors::ServiceSnapshot> = Vec::new();

    let http_client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .ok();

    #[cfg(target_os = "windows")]
    {
        let pipe_token = ipc_token.clone();
        let pipe_dir = data_dir.clone();
        let pipe_ready = std::sync::Arc::clone(&ipc_ready);
        tokio::spawn(async move {
            if let Err(e) = pipe::run_named_pipe_server(pipe_token, pipe_dir, pipe_ready).await {
                tracing::error!("named pipe server exited: {e}");
            }
        });
    }
    #[cfg(target_os = "linux")]
    {
        let sock_token = ipc_token.clone();
        let sock_dir = data_dir.clone();
        let sock_ready = std::sync::Arc::clone(&ipc_ready);
        tokio::spawn(async move {
            if let Err(e) = pipe::run_unix_socket_server(
                argus_shared::UNIX_SOCKET_PATH.to_string(),
                sock_token,
                sock_dir,
                sock_ready,
            )
            .await
            {
                tracing::error!("unix socket server exited: {e}");
            }
        });
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = ipc_token;
        let _ = ipc_ready;
    }

    let mut sample_tick =
        tokio::time::interval(Duration::from_secs(sync_cfg.sampling_interval_secs));
    let mut heartbeat_tick = tokio::time::interval(Duration::from_secs(30));
    let mut summary_tick =
        tokio::time::interval(Duration::from_secs(sync_cfg.telemetry_sync_interval_secs));
    let mut prev_mem: Option<f64> = None;
    let mut sync_failures: u32 = 0;

    #[cfg(target_os = "windows")]
    let _job = win_job::ScopedJobObject::create_kill_on_close().ok();

    if let Ok(local_db) = LocalDatabase::open(&data_dir.join("argus_local.db"), 2000, 5000) {
        let _ = local_db.append_log(
            "INFO",
            "agent-core",
            &format!(
                "Started ArgusHostAgent schema={} capabilities={}",
                local_db.schema_version().unwrap_or(0),
                default_capabilities().len()
            ),
        );
        #[cfg(target_os = "windows")]
        for ev in win_events::query_recent_system_events(5) {
            let _ = local_db.append_log("WARN", "win-eventlog", &ev);
        }
    }

    loop {
        tokio::select! {
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    tracing::info!("ArgusHostAgent stopping cleanly");
                    break;
                }
            }
            _ = sample_tick.tick() => {
                let persisted = pipe::load_identity(&data_dir);
                let agent_id = persisted
                    .as_ref()
                    .map(|i| i.agent_id.clone())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| std::env::var("ARGUS_AGENT_ID").unwrap_or_else(|_| "unclaimed".to_string()));
                let watched_services = persisted
                    .as_ref()
                    .map(|i| i.watched_services.clone())
                    .unwrap_or_default();

                let (hw, procs) = collect_hardware_and_processes(15);
                let hung_apps = detect_hung_windows(&procs);
                let svcs = query_watched_services(&watched_services);
                last_procs = procs.clone();
                last_hung = hung_apps.clone();
                last_svcs = svcs.clone();

                let now = epoch_secs();
                let sample_id = format!("smp-{now}");
                let reading = TelemetryReading {
                    id: sample_id.clone(),
                    at: format!("{now}"),
                    cpu: hw.cpu_percent,
                    memory: hw.memory_percent,
                    disks: hw.disks.clone(),
                    services: svcs
                        .iter()
                        .map(|s| argus_shared::ServiceReading {
                            name: s.name.clone(),
                            state: s.state.clone(),
                        })
                        .collect(),
                };
                if let Ok(store) = AgentStore::open(&data_dir.join("queue.db"), 500) {
                    let _ = store.enqueue_metric(&reading);
                }
                if let Ok(local_db) = LocalDatabase::open(&data_dir.join("argus_local.db"), 2000, 5000) {
                    let payload = serde_json::json!({
                        "hw": hw,
                        "processes": procs,
                        "hungApps": hung_apps,
                    }).to_string();
                    let _ = local_db.record_telemetry_sample(&sample_id, hw.cpu_percent, hw.memory_percent, &payload, now);

                    let app_checks = if let Ok(addr) = std::env::var("ARGUS_LOCAL_TCP_PROBE") {
                        vec![check_tcp_endpoint("local-tcp", &addr, Duration::from_secs(2))]
                    } else {
                        Vec::new()
                    };
                    let mut assessment = evaluate_local_intelligence(&agent_id, &hw, &svcs, &app_checks, prev_mem, now);
                    assessment.detected_incidents.extend(evaluate_process_and_hung_apps(
                        &agent_id,
                        &procs,
                        &hung_apps,
                        hw.total_memory_bytes,
                        now,
                    ));
                    for inc in &assessment.detected_incidents {
                        if local_db.upsert_incident(inc).unwrap_or(false) {
                            let ev_id = format!("inc-{}-{}", inc.fingerprint, now);
                            let _ = local_db.enqueue_sync(&ev_id, "incident", "immediate", &serde_json::to_string(inc).unwrap_or_default());
                        }
                    }
                    for fp in &assessment.resolved_fingerprints {
                        let _ = local_db.resolve_incident(fp, now);
                    }
                }
                prev_mem = Some(hw.memory_percent);
            }
            _ = summary_tick.tick() => {
                let persisted = pipe::load_identity(&data_dir);
                let backend_url = persisted
                    .as_ref()
                    .map(|i| i.backend_url.clone())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| std::env::var("ARGUS_BACKEND_URL").unwrap_or_default());
                if backend_url.is_empty() {
                    continue;
                }
                let Some(token) = load_protected_backend_token(&data_dir) else { continue };
                let Some(client) = http_client.as_ref() else { continue };
                let (hw, procs) = collect_hardware_and_processes(15);
                let _ = client
                    .post(format!("{backend_url}/api/v1/agent/telemetry-summary"))
                    .bearer_auth(&token)
                    .json(&serde_json::json!({
                        "avgCpu": hw.cpu_percent,
                        "avgMemory": hw.memory_percent,
                        "disks": hw.disks,
                        "topProcesses": procs,
                    }))
                    .send()
                    .await;
            }
            _ = heartbeat_tick.tick() => {
                let persisted = pipe::load_identity(&data_dir);
                let backend_url = persisted
                    .as_ref()
                    .map(|i| i.backend_url.clone())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| std::env::var("ARGUS_BACKEND_URL").unwrap_or_default());
                let agent_id = persisted
                    .as_ref()
                    .map(|i| i.agent_id.clone())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| std::env::var("ARGUS_AGENT_ID").unwrap_or_else(|_| "unclaimed".to_string()));
                if backend_url.is_empty() {
                    continue;
                }
                let Some(token) = load_protected_backend_token(&data_dir) else {
                    continue;
                };
                let Some(client) = http_client.as_ref() else {
                    continue;
                };

                let (hw, _) = collect_hardware_and_processes(1);
                if !inventory_sent {
                    if let Ok(inv_resp) = client
                        .post(format!("{backend_url}/api/v1/agent/inventory"))
                        .bearer_auth(&token)
                        .json(&serde_json::json!({
                            "hostname": hw.hostname,
                            "osName": hw.os_name,
                            "osVersion": hw.os_version,
                            "arch": hw.arch,
                            "cpuCores": hw.per_core_cpu.len().max(1),
                            "totalMemoryBytes": hw.total_memory_bytes,
                        }))
                        .send()
                        .await
                    {
                        if inv_resp.status().is_success() {
                            inventory_sent = true;
                        }
                    }
                }

                let _ = client
                    .post(format!("{backend_url}/api/v1/agent/heartbeat"))
                    .bearer_auth(&token)
                    .json(&serde_json::json!({
                        "hostname": hw.hostname,
                        "osVersion": hw.os_version,
                        "agentVersion": env!("CARGO_PKG_VERSION"),
                    }))
                    .send()
                    .await;

                if let Ok(local_db) = LocalDatabase::open(&data_dir.join("argus_local.db"), 2000, 5000) {
                    if let Ok(items) = local_db.peek_sync_batch(20) {
                        if !items.is_empty() {
                            let seqs: Vec<i64> = items.iter().map(|i| i.seq).collect();
                            if let Ok(resp) = client
                                .post(format!("{backend_url}/api/v1/agent/incidents"))
                                .bearer_auth(&token)
                                .json(&serde_json::json!({ "events": items }))
                                .send()
                                .await
                            {
                                if resp.status().is_success() {
                                    sync_failures = 0;
                                    let _ = local_db.ack_sync_seqs(&seqs);
                                } else {
                                    sync_failures = sync_failures.saturating_add(1);
                                    let _ = local_db.append_log(
                                        "WARN",
                                        "sync-engine",
                                        &format!("Incident sync HTTP {}, backoff {:?}", resp.status(), backoff_with_jitter(sync_failures, 2, 120)),
                                    );
                                }
                            }
                        }
                    }
                }

                if let Ok(store) = AgentStore::open(&data_dir.join("queue.db"), 500) {
                    if let Ok(batch) = store.peek_batch(20) {
                        if !batch.is_empty() {
                            let seqs: Vec<i64> = batch.iter().map(|(s, _)| *s).collect();
                            let readings: Vec<serde_json::Value> = batch
                                .into_iter()
                                .enumerate()
                                .map(|(idx, (_, r))| {
                                    let is_last = idx + 1 == seqs.len();
                                    serde_json::json!({
                                        "id": r.id,
                                        "at": r.at,
                                        "cpu": r.cpu,
                                        "memory": r.memory,
                                        "disks": r.disks,
                                        "services": if r.services.is_empty() { serde_json::json!(last_svcs) } else { serde_json::json!(r.services) },
                                        "topProcesses": if is_last { serde_json::json!(last_procs) } else { serde_json::json!([]) },
                                        "hungApps": if is_last { serde_json::json!(last_hung) } else { serde_json::json!([]) },
                                    })
                                })
                                .collect();
                            if let Ok(resp) = client
                                .post(format!("{backend_url}/api/v1/agent/telemetry"))
                                .bearer_auth(&token)
                                .json(&serde_json::json!({ "readings": readings }))
                                .send()
                                .await
                            {
                                if resp.status().is_success() {
                                    let _ = store.delete_seqs(&seqs);
                                }
                            }
                        }
                    }

                    if let Ok(resp) = client
                        .get(format!("{backend_url}/api/v1/agent/commands"))
                        .bearer_auth(&token)
                        .send()
                        .await
                    {
                        if let Ok(body) = resp.json::<serde_json::Value>().await {
                            if let Some(cmds) = body.get("commands").and_then(|v| v.as_array()) {
                                let ctrl = WindowsScController;
                                let approved = BTreeSet::new();
                                for raw in cmds {
                                    if let Ok(cmd) = serde_json::from_value::<RemoteCommand>(raw.clone()) {
                                        let _ = execute_restart_command(
                                            &store,
                                            &ctrl,
                                            &cmd,
                                            &agent_id,
                                            &approved,
                                            "9999-12-31T23:59:59Z",
                                            Duration::from_millis(250),
                                            Duration::from_secs(30),
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
define_windows_service!(ffi_service_main, windows_service_main);

#[cfg(target_os = "windows")]
fn windows_service_main(_arguments: Vec<std::ffi::OsString>) {
    let (tx, rx) = tokio::sync::watch::channel(false);
    let event_handler = move |control_event| -> ServiceControlHandlerResult {
        match control_event {
            ServiceControl::Stop | ServiceControl::Shutdown => {
                let _ = tx.send(true);
                ServiceControlHandlerResult::NoError
            }
            ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
            _ => ServiceControlHandlerResult::NotImplemented,
        }
    };

    if let Ok(status_handle) = service_control_handler::register(SERVICE_NAME, event_handler) {
        let _ = status_handle.set_service_status(ServiceStatus {
            service_type: ServiceType::OWN_PROCESS,
            current_state: ServiceState::Running,
            controls_accepted: ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN,
            exit_code: ServiceExitCode::Win32(0),
            checkpoint: 0,
            wait_hint: Duration::from_secs(10),
            process_id: None,
        });

        if let Ok(rt) = tokio::runtime::Runtime::new() {
            rt.block_on(run_agent_runtime(rx));
        }

        let _ = status_handle.set_service_status(ServiceStatus {
            service_type: ServiceType::OWN_PROCESS,
            current_state: ServiceState::Stopped,
            controls_accepted: ServiceControlAccept::empty(),
            exit_code: ServiceExitCode::Win32(0),
            checkpoint: 0,
            wait_hint: Duration::ZERO,
            process_id: None,
        });
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version") {
        println!("argus-agent {}", env!("CARGO_PKG_VERSION"));
        return;
    }

    if args.iter().any(|a| a == "--health") {
        let data_dir = default_data_dir();
        let queue_len = AgentStore::open(&data_dir.join("queue.db"), 500)
            .and_then(|s| s.queue_len())
            .unwrap_or(0);
        let (hw, procs) = collect_hardware_and_processes(5);
        #[cfg(target_os = "windows")]
        let disk_queue = win_perf::sample_disk_queue_length();
        #[cfg(not(target_os = "windows"))]
        let disk_queue: Option<f64> = None;
        #[cfg(target_os = "windows")]
        let self_signed = std::env::current_exe()
            .ok()
            .and_then(|p| win_trust::verify_authenticode_signature(&p).ok())
            .unwrap_or(false);
        #[cfg(not(target_os = "windows"))]
        let self_signed = false;
        println!(
            "{}",
            serde_json::json!({
                "ok": true,
                "serviceName": SERVICE_NAME,
                "version": env!("CARGO_PKG_VERSION"),
                "queueSize": queue_len,
                "cpuPercent": hw.cpu_percent,
                "memoryPercent": hw.memory_percent,
                "diskQueueLength": disk_queue,
                "authenticodeSigned": self_signed,
                "uptimeSecs": hw.uptime_secs,
                "topProcesses": procs.len(),
                "dataDir": data_dir,
            })
        );
        return;
    }

    if args.iter().any(|a| a == "--service-run") {
        tracing_subscriber::fmt::init();
        #[cfg(target_os = "windows")]
        if service_dispatcher::start(SERVICE_NAME, ffi_service_main).is_ok() {
            return;
        }
        if let Ok(rt) = tokio::runtime::Runtime::new() {
            let (_tx, rx) = tokio::sync::watch::channel(false);
            rt.block_on(run_agent_runtime(rx));
        }
        return;
    }

    eprintln!("Usage: argus-agent [--version | --health | --service-run]");
    std::process::exit(2);
}
