mod logging;

use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Command;
use tauri::Manager;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn background_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub os: String,
    pub arch: String,
    pub supported: bool,
    pub hostname: String,
    pub webview2_available: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceStatus {
    pub installed: bool,
    pub running: bool,
    pub version: String,
    pub ipc_endpoint: String,
    pub healthy: bool,
    pub message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpcRequest {
    pub operation: String,
    pub params: serde_json::Value,
}

const ALLOWED_IPC_OPS: &[&str] = &[
    "get_service_status",
    "get_machine_information",
    "get_registration_status",
    "discover_applications",
    "discover_docker",
    "list_integrations",
    "test_integration",
    "configure_integration",
    "disconnect_integration",
    "claim_enrollment",
    "get_agent_diagnostics",
    "check_updates",
    "request_safe_service_restart",
];

fn resolve_resource(resource_dir: &PathBuf, candidates: &[&str]) -> Option<PathBuf> {
    for rel in candidates {
        let p = resource_dir.join(rel);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn read_ipc_token() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    let path = {
        let base = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".to_string());
        PathBuf::from(base).join("ArgusSentinel").join("ipc_token")
    };
    #[cfg(not(target_os = "windows"))]
    let path = PathBuf::from("/etc/argus-agent/ipc_token");

    std::fs::read_to_string(&path)
        .map(|s| s.trim().to_string())
        .map_err(|e| format!("Failed to read IPC token at {}: {}", path.display(), e))
}

#[tauri::command]
fn detect_system() -> SystemInfo {
    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let supported = matches!(os.as_str(), "windows" | "linux");
    let hostname = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown-host".to_string());

    #[cfg(target_os = "windows")]
    let webview2_available = background_cmd("reg")
        .args([
            "query",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
            "/v",
            "pv",
        ])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
        || background_cmd("reg")
            .args([
                "query",
                r"HKCU\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
                "/v",
                "pv",
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
    #[cfg(not(target_os = "windows"))]
    let webview2_available = true;

    logging::write_event(
        "connection-center",
        "INFO",
        "connection-center",
        "detect_system",
        "sys-detect",
        "ok",
        &format!("Detected OS={} arch={} webview2={}", os, arch, webview2_available),
        None,
    );

    SystemInfo {
        os,
        arch,
        supported,
        hostname,
        webview2_available,
    }
}

fn get_installed_agent_version(binary_path: &str) -> String {
    match background_cmd(binary_path).arg("--version").output() {
        Ok(out) if out.status.success() => {
            let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
            raw.split_whitespace()
                .last()
                .filter(|s| !s.is_empty())
                .unwrap_or("unknown")
                .to_string()
        }
        _ => "unknown".to_string(),
    }
}

fn validate_installer_result_json(raw: &str, corr_id: &str, log_file: &str) -> Result<serde_json::Value, String> {
    let trimmed = raw.trim_start_matches('\u{feff}').trim();
    let parsed: serde_json::Value = serde_json::from_str(trimmed).map_err(|e| {
        serde_json::json!({
            "correlationId": corr_id,
            "failureClass": "result_file_invalid",
            "failedStage": "result_file_invalid",
            "logFile": log_file,
            "message": format!("Installer result JSON is malformed: {}", e),
            "correctiveAction": "Inspect C:\\ProgramData\\ArgusSentinel\\logs\\installer.log and retry installation."
        })
        .to_string()
    })?;

    let ok = parsed.get("ok").and_then(|v| v.as_bool());
    if ok == Some(false) {
        return Err(classify_structured_failure(&parsed, corr_id, log_file));
    }

    let has_corr = parsed
        .get("correlationId")
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let registered = parsed
        .get("serviceRegistered")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let running = parsed
        .get("serviceRunning")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    if ok != Some(true) || !has_corr || !registered || !running {
        return Err(serde_json::json!({
            "correlationId": corr_id,
            "failureClass": "result_file_invalid",
            "failedStage": "result_file_invalid",
            "logFile": log_file,
            "message": "Installer result JSON is missing required verification fields (ok, correlationId, serviceRegistered, serviceRunning).",
            "correctiveAction": "Inspect C:\\ProgramData\\ArgusSentinel\\logs\\installer.log and retry installation."
        })
        .to_string());
    }

    Ok(parsed)
}

fn classify_structured_failure(val: &serde_json::Value, corr_id: &str, log_file: &str) -> String {
    let stage = val
        .get("failedStage")
        .and_then(|v| v.as_str())
        .unwrap_or("installer_execution");
    let failure_class = match stage {
        "uac_elevation" => "uac_elevation",
        "elevation_launch" => "elevation_launch",
        "register_service" | "service_registration" => "service_registration",
        "start_service" | "verify_service" | "service_startup" => "service_startup",
        "ipc_initialization" | "ipc_verification" => "ipc_initialization",
        "result_file_invalid" => "result_file_invalid",
        _ => "installer_execution",
    };
    let mut obj = val.as_object().cloned().unwrap_or_default();
    obj.entry("correlationId".to_string())
        .or_insert_with(|| serde_json::Value::String(corr_id.to_string()));
    obj.entry("logFile".to_string())
        .or_insert_with(|| serde_json::Value::String(log_file.to_string()));
    obj.insert(
        "failureClass".to_string(),
        serde_json::Value::String(failure_class.to_string()),
    );
    serde_json::Value::Object(obj).to_string()
}

fn classify_installer_failure(
    exit_code: Option<i32>,
    structured: Option<&str>,
    stdout: &str,
    stderr: &str,
    corr_id: &str,
    log_file: &str,
) -> String {
    if let Some(raw) = structured {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw.trim_start_matches('\u{feff}')) {
            return classify_structured_failure(&val, corr_id, log_file);
        }
    }
    if exit_code == Some(1223) {
        return serde_json::json!({
            "correlationId": corr_id,
            "failureClass": "uac_elevation",
            "failedStage": "uac_elevation",
            "windowsErrorCode": "1223",
            "powershellExitCode": 1223,
            "logFile": log_file,
            "message": "Administrator UAC prompt was cancelled by the user.",
            "correctiveAction": "Click Retry Installation and accept the Windows Administrator UAC prompt."
        })
        .to_string();
    }
    serde_json::json!({
        "correlationId": corr_id,
        "failureClass": "installer_execution",
        "failedStage": "installer_execution",
        "windowsErrorCode": exit_code.map(|c| c.to_string()).unwrap_or_else(|| "1".to_string()),
        "powershellExitCode": exit_code,
        "stdout": stdout,
        "stderr": stderr,
        "expectedPath": r"C:\Program Files\ArgusSentinel\argus-agent.exe",
        "logFile": log_file,
        "message": format!("Installer failed with exit code {:?}", exit_code),
        "correctiveAction": "Inspect installer.log for detailed stage failure and retry."
    })
    .to_string()
}

fn retry_with_backoff<T, F>(
    max_attempts: usize,
    delay: std::time::Duration,
    mut op: F,
) -> Result<T, String>
where
    F: FnMut(usize) -> Result<T, String>,
{
    let attempts = max_attempts.max(1);
    let mut last_err = String::from("Operation failed");
    for attempt in 1..=attempts {
        match op(attempt) {
            Ok(v) => return Ok(v),
            Err(e) => {
                last_err = e;
                if attempt < attempts && !delay.is_zero() {
                    std::thread::sleep(delay);
                }
            }
        }
    }
    Err(last_err)
}

#[tauri::command]
fn check_host_service() -> ServiceStatus {
    #[cfg(target_os = "windows")]
    let status = {
        let out = background_cmd("sc.exe").args(["query", "ArgusHostAgent"]).output();
        match out {
            Ok(o) if o.status.success() => {
                let text = String::from_utf8_lossy(&o.stdout);
                let running = text.contains("RUNNING");
                let version = get_installed_agent_version(r"C:\Program Files\ArgusSentinel\argus-agent.exe");
                ServiceStatus {
                    installed: true,
                    running,
                    version,
                    ipc_endpoint: r"\\.\pipe\argus-sentinel-agent".to_string(),
                    healthy: running,
                    message: if running {
                        "ArgusHostAgent service is running".to_string()
                    } else {
                        "ArgusHostAgent service is installed but stopped".to_string()
                    },
                }
            }
            _ => ServiceStatus {
                installed: false,
                running: false,
                version: "".to_string(),
                ipc_endpoint: r"\\.\pipe\argus-sentinel-agent".to_string(),
                healthy: false,
                message: "ArgusHostAgent Windows Service is not installed".to_string(),
            },
        }
    };
    #[cfg(target_os = "linux")]
    let status = {
        let out = Command::new("systemctl")
            .args(["is-active", "argus-agent.service"])
            .output();
        let running = matches!(out, Ok(ref o) if o.status.success());
        ServiceStatus {
            installed: running || std::path::Path::new("/etc/systemd/system/argus-agent.service").exists(),
            running,
            version: get_installed_agent_version("/opt/argus-agent/argus-agent"),
            ipc_endpoint: "/run/argus-agent/argus.sock".to_string(),
            healthy: running,
            message: if running {
                "argus-agent.service is active".to_string()
            } else {
                "argus-agent.service is not active".to_string()
            },
        }
    };
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let status = ServiceStatus {
        installed: false,
        running: false,
        version: "".to_string(),
        ipc_endpoint: "".to_string(),
        healthy: false,
        message: "Unsupported OS".to_string(),
    };

    logging::write_event(
        "connection-center",
        "DEBUG",
        "connection-center",
        "check_host_service",
        "svc-check",
        if status.healthy { "ok" } else { "unhealthy" },
        &status.message,
        None,
    );
    status
}

#[tauri::command]
fn install_host_service(app: tauri::AppHandle) -> Result<ServiceStatus, String> {
    let corr_id = format!("inst-{}", logging::iso_now());
    logging::write_event(
        "installer",
        "INFO",
        "connection-center",
        "install_host_service_start",
        &corr_id,
        "started",
        "Initiating Host Service installation",
        None,
    );

    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|e| format!("Failed to locate bundled resources: {}", e))?;

    #[cfg(target_os = "windows")]
    {
        let script = resolve_resource(
            &resource_dir,
            &[
                "_up_/installers/windows/install-argus.ps1",
                "installers/windows/install-argus.ps1",
                "install-argus.ps1",
            ],
        )
        .ok_or_else(|| {
            let msg = format!(
                "Missing bundled PowerShell installer in {}",
                resource_dir.display()
            );
            logging::write_event(
                "installer",
                "ERROR",
                "connection-center",
                "locate_installer_script",
                &corr_id,
                "failed",
                &msg,
                Some("MISSING_INSTALLER_SCRIPT"),
            );
            serde_json::json!({
                "failedStage": "locate_installer_script",
                "message": msg,
                "logFile": logging::default_log_dir().join("installer.log").to_string_lossy(),
                "correctiveAction": "Reinstall Argus Connection Center from the official setup package."
            })
            .to_string()
        })?;

        let binary = resolve_resource(
            &resource_dir,
            &[
                "resources/argus-agent.exe",
                "argus-agent.exe",
                "_up_/src-tauri/resources/argus-agent.exe",
            ],
        )
        .ok_or_else(|| {
            let msg = format!(
                "Missing bundled argus-agent.exe in {}",
                resource_dir.display()
            );
            logging::write_event(
                "installer",
                "ERROR",
                "connection-center",
                "locate_agent_binary",
                &corr_id,
                "failed",
                &msg,
                Some("MISSING_AGENT_BINARY"),
            );
            serde_json::json!({
                "failedStage": "locate_agent_binary",
                "message": msg,
                "logFile": logging::default_log_dir().join("installer.log").to_string_lossy(),
                "correctiveAction": "Reinstall Argus Connection Center; the bundled Host Agent binary is missing."
            })
            .to_string()
        })?;

        let result_json = std::env::temp_dir().join(format!("argus-install-{}.json", corr_id));
        let ps_script_args = format!(
            "-NoProfile -ExecutionPolicy Bypass -File \"{}\" -LocalBinaryPath \"{}\" -CorrelationId \"{}\" -ResultJsonPath \"{}\"",
            script.display(),
            binary.display(),
            corr_id,
            result_json.display()
        );
        let ps_wrapper = format!(
            "$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); \
            if ($isAdmin) {{ \
              & powershell.exe {0}; exit $LASTEXITCODE \
            }} else {{ \
              try {{ \
                $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '{1}'; \
                exit $p.ExitCode \
              }} catch {{ \
                if ($_.Exception.Message -match 'canceled|1223') {{ exit 1223 }} \
                Write-Error $_.Exception.Message; exit 1 \
              }} \
            }}",
            ps_script_args,
            ps_script_args.replace('\'', "''")
        );
        let output = background_cmd("powershell.exe")
            .args(["-NoProfile", "-Command", &ps_wrapper])
            .output()
            .map_err(|e| {
                serde_json::json!({
                    "correlationId": corr_id,
                    "failureClass": "elevation_launch",
                    "failedStage": "elevation_launch",
                    "message": format!("Failed to launch PowerShell: {}", e),
                    "logFile": logging::default_log_dir().join("installer.log").to_string_lossy(),
                    "correctiveAction": "Ensure Windows PowerShell is available and retry."
                })
                .to_string()
            })?;

        let log_file = logging::default_log_dir()
            .join("installer.log")
            .to_string_lossy()
            .to_string();
        let structured = std::fs::read_to_string(&result_json)
            .ok()
            .map(|s| s.trim_start_matches('\u{feff}').to_string());
        let _ = std::fs::remove_file(&result_json);

        let exit_code = output.status.code();
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).to_string();
            logging::write_event(
                "installer",
                "ERROR",
                "connection-center",
                "install_host_service_failed",
                &corr_id,
                "failed",
                &format!("Installer exited with {:?}: {}", exit_code, stderr),
                exit_code.map(|c| c.to_string()).as_deref(),
            );
            return Err(classify_installer_failure(
                exit_code,
                structured.as_deref(),
                &stdout,
                &stderr,
                &corr_id,
                &log_file,
            ));
        }

        let raw_result = structured.ok_or_else(|| {
            serde_json::json!({
                "correlationId": corr_id,
                "failureClass": "result_file_invalid",
                "failedStage": "result_file_invalid",
                "logFile": log_file,
                "message": "Installer exited with code 0 but did not write a structured result JSON file.",
                "correctiveAction": "Inspect C:\\ProgramData\\ArgusSentinel\\logs\\installer.log and retry installation."
            })
            .to_string()
        })?;
        validate_installer_result_json(&raw_result, &corr_id, &log_file)?;

        let svc = check_host_service();
        if !svc.installed {
            return Err(serde_json::json!({
                "correlationId": corr_id,
                "failureClass": "service_registration",
                "failedStage": "service_registration",
                "serviceRegistered": false,
                "serviceRunning": false,
                "message": svc.message,
                "logFile": log_file,
                "correctiveAction": "Check C:\\ProgramData\\ArgusSentinel\\logs\\installer.log and retry."
            })
            .to_string());
        }
        if !svc.running || !svc.healthy {
            return Err(serde_json::json!({
                "correlationId": corr_id,
                "failureClass": "service_startup",
                "failedStage": "service_startup",
                "serviceRegistered": svc.installed,
                "serviceRunning": svc.running,
                "message": svc.message,
                "logFile": log_file,
                "correctiveAction": "Check C:\\ProgramData\\ArgusSentinel\\logs\\installer.log and host-agent.log, then retry."
            })
            .to_string());
        }

        // Bounded retry for Named Pipe initialization after service startup
        let ipc_check = retry_with_backoff(10, std::time::Duration::from_millis(500), |_| {
            invoke_host_ipc(IpcRequest {
                operation: "get_service_status".to_string(),
                params: serde_json::json!({}),
            })
        });
        if let Err(ipc_err) = ipc_check {
            return Err(serde_json::json!({
                "correlationId": corr_id,
                "failureClass": "ipc_initialization",
                "failedStage": "ipc_initialization",
                "serviceRegistered": true,
                "serviceRunning": true,
                "message": format!("Service is running but IPC remained unavailable after retries: {}", ipc_err),
                "logFile": logging::default_log_dir().join("ipc.log").to_string_lossy(),
                "correctiveAction": "Wait a few seconds for Named Pipe initialization and click Retry Installation."
            })
            .to_string());
        }
        Ok(svc)
    }

    #[cfg(target_os = "linux")]
    {
        let script = resolve_resource(
            &resource_dir,
            &[
                "_up_/installers/linux/install-argus.sh",
                "installers/linux/install-argus.sh",
                "install-argus.sh",
            ],
        )
        .ok_or_else(|| "Missing bundled Linux install-argus.sh".to_string())?;
        let binary = resolve_resource(
            &resource_dir,
            &[
                "resources/argus-agent",
                "argus-agent",
                "_up_/src-tauri/resources/argus-agent",
            ],
        )
        .ok_or_else(|| "Missing bundled argus-agent binary".to_string())?;

        let status = Command::new("pkexec")
            .args([
                "bash",
                &script.to_string_lossy(),
                "--local-binary",
                &binary.to_string_lossy(),
            ])
            .status()
            .map_err(|e| format!("Failed to launch elevated Linux installer via pkexec: {}", e))?;
        if !status.success() {
            return Err("Elevated Linux service installation did not complete".to_string());
        }
        let svc = check_host_service();
        if !svc.installed || !svc.running {
            return Err(format!("argus-agent.service did not reach active state: {}", svc.message));
        }
        let ipc_check = retry_with_backoff(10, std::time::Duration::from_millis(500), |_| {
            invoke_host_ipc(IpcRequest {
                operation: "get_service_status".to_string(),
                params: serde_json::json!({}),
            })
        });
        if let Err(ipc_err) = ipc_check {
            return Err(format!("Linux service is active but IPC remained unavailable: {}", ipc_err));
        }
        Ok(svc)
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Err("Unsupported OS for Host Service installation".to_string())
    }
}

#[tauri::command]
fn invoke_host_ipc(req: IpcRequest) -> Result<serde_json::Value, String> {
    if !ALLOWED_IPC_OPS.contains(&req.operation.as_str()) {
        logging::write_event(
            "ipc",
            "WARNING",
            "connection-center",
            &req.operation,
            "ipc-deny",
            "rejected",
            "Rejected non-allowlisted IPC operation",
            Some("FORBIDDEN_IPC_OP"),
        );
        return Err(format!("IPC operation '{}' is not in allowlist", req.operation));
    }

    let token = read_ipc_token()?;
    let payload = serde_json::json!({
        "operation": req.operation,
        "auth_token": token,
        "params": req.params
    })
    .to_string();

    #[cfg(target_os = "windows")]
    let raw_resp = {
        let mut pipe = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(r"\\.\pipe\argus-sentinel-agent")
            .map_err(|e| {
                logging::write_event(
                    "ipc",
                    "ERROR",
                    "connection-center",
                    &req.operation,
                    "ipc-conn",
                    "failed",
                    &format!("Named pipe connection failed: {}", e),
                    Some("IPC_CONNECT_FAILED"),
                );
                format!("Failed to connect to Host Service Named Pipe: {}", e)
            })?;
        pipe.write_all(payload.as_bytes())
            .map_err(|e| format!("Failed to write to Named Pipe: {}", e))?;
        let mut buf = String::new();
        pipe.read_to_string(&mut buf)
            .map_err(|e| format!("Failed to read from Named Pipe: {}", e))?;
        buf
    };

    #[cfg(target_os = "linux")]
    let raw_resp = {
        use std::os::unix::net::UnixStream;
        let mut stream = UnixStream::connect("/run/argus-agent/argus.sock")
            .map_err(|e| format!("Failed to connect to Host Service Unix socket: {}", e))?;
        stream
            .write_all(payload.as_bytes())
            .map_err(|e| format!("Failed to write to Unix socket: {}", e))?;
        stream.shutdown(std::net::Shutdown::Write).ok();
        let mut buf = String::new();
        stream
            .read_to_string(&mut buf)
            .map_err(|e| format!("Failed to read from Unix socket: {}", e))?;
        buf
    };

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let raw_resp = String::new();

    let parsed: serde_json::Value = serde_json::from_str(&raw_resp)
        .map_err(|e| format!("Invalid JSON response from Host Service IPC: {}", e))?;
    logging::write_event(
        "ipc",
        "DEBUG",
        "connection-center",
        &req.operation,
        "ipc-call",
        if parsed.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
            "ok"
        } else {
            "failed"
        },
        &format!("IPC operation '{}' completed", req.operation),
        None,
    );
    Ok(parsed)
}

#[tauri::command]
fn get_log_config() -> logging::LogConfig {
    logging::load_log_config()
}

#[tauri::command]
fn set_log_config(enabled: bool, level: String) -> Result<logging::LogConfig, String> {
    logging::save_log_config(enabled, &level)
}

#[tauri::command]
fn read_logs(
    stream: String,
    min_level: Option<String>,
    search: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<serde_json::Value>, String> {
    logging::read_allowlisted_logs(
        &stream,
        min_level.as_deref(),
        search.as_deref(),
        limit.unwrap_or(200),
    )
}

#[tauri::command]
fn export_logs() -> Result<String, String> {
    logging::export_redacted_bundle()
}

#[tauri::command]
fn clear_logs() -> Result<(), String> {
    logging::clear_all_logs()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::write_event(
        "connection-center",
        "INFO",
        "connection-center",
        "app_startup",
        "startup",
        "ok",
        "Argus Sentinel Connection Center started",
        None,
    );
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            detect_system,
            check_host_service,
            install_host_service,
            invoke_host_ipc,
            get_log_config,
            set_log_config,
            read_logs,
            export_logs,
            clear_logs
        ])
        .run(tauri::generate_context!())
        .expect("error while running Argus Sentinel Connection Center");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_complete_installer_result_json() {
        let raw = r#"{"ok":true,"correlationId":"corr-1","serviceRegistered":true,"serviceRunning":true}"#;
        let parsed = validate_installer_result_json(raw, "corr-1", "installer.log").unwrap();
        assert_eq!(parsed["ok"], serde_json::json!(true));
    }

    #[test]
    fn rejects_malformed_or_incomplete_result_json() {
        let malformed = validate_installer_result_json("{not-json", "corr-2", "installer.log");
        assert!(malformed.is_err());
        assert!(malformed.unwrap_err().contains("result_file_invalid"));

        let missing_fields = validate_installer_result_json(
            r#"{"ok":true,"correlationId":"corr-2","serviceRegistered":true,"serviceRunning":false}"#,
            "corr-2",
            "installer.log",
        );
        assert!(missing_fields.is_err());
        assert!(missing_fields.unwrap_err().contains("result_file_invalid"));
    }

    #[test]
    fn classifies_uac_and_service_registration_failures_separately() {
        let uac = classify_installer_failure(Some(1223), None, "", "", "corr-3", "installer.log");
        let uac_val: serde_json::Value = serde_json::from_str(&uac).unwrap();
        assert_eq!(uac_val["failureClass"], "uac_elevation");

        let sc_err = classify_installer_failure(
            Some(1639),
            Some(r#"{"ok":false,"failedStage":"register_service","windowsErrorCode":"1639"}"#),
            "",
            "",
            "corr-4",
            "installer.log",
        );
        let sc_val: serde_json::Value = serde_json::from_str(&sc_err).unwrap();
        assert_eq!(sc_val["failureClass"], "service_registration");
    }

    #[test]
    fn retry_with_backoff_retries_until_success_or_limit() {
        let mut count = 0usize;
        let ok = retry_with_backoff(5, std::time::Duration::from_millis(0), |attempt| {
            count = attempt;
            if attempt < 3 {
                Err("pipe busy".to_string())
            } else {
                Ok("connected")
            }
        });
        assert_eq!(ok.unwrap(), "connected");
        assert_eq!(count, 3);

        let err = retry_with_backoff::<(), _>(3, std::time::Duration::from_millis(0), |_| {
            Err("still unavailable".to_string())
        });
        assert_eq!(err.unwrap_err(), "still unavailable");
    }
}
