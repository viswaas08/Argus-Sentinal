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
    "get_live_telemetry",
    "discover_services",
    "set_watched_services",
    "run_checks",
    "get_diagnostics",
    "unenroll",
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
        &format!(
            "Detected OS={} arch={} webview2={}",
            os, arch, webview2_available
        ),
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

fn validate_installer_result_json(
    raw: &str,
    corr_id: &str,
    log_file: &str,
) -> Result<serde_json::Value, String> {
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
        if let Ok(val) =
            serde_json::from_str::<serde_json::Value>(raw.trim_start_matches('\u{feff}'))
        {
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

#[cfg(test)]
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

fn resolve_installed_agent_binary() -> String {
    if let Ok(qc) = background_cmd("sc.exe")
        .args(["qc", "ArgusHostAgent"])
        .output()
    {
        if qc.status.success() {
            let text = String::from_utf8_lossy(&qc.stdout);
            for line in text.lines() {
                if let Some(rest) = line.trim().strip_prefix("BINARY_PATH_NAME") {
                    let val = rest.trim_start_matches([':', ' ']).trim();
                    if let Some(stripped) = val.strip_prefix('"') {
                        if let Some(end_q) = stripped.find('"') {
                            return stripped[..end_q].to_string();
                        }
                    } else if let Some(first) = val.split_whitespace().next() {
                        if !first.is_empty() {
                            return first.to_string();
                        }
                    }
                }
            }
        }
    }
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("argus-agent.exe")))
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| r"C:\Program Files\ArgusSentinel\argus-agent.exe".to_string())
}

#[tauri::command]
fn check_host_service() -> ServiceStatus {
    #[cfg(target_os = "windows")]
    let status = {
        let out = background_cmd("sc.exe")
            .args(["query", "ArgusHostAgent"])
            .output();
        match out {
            Ok(o) if o.status.success() => {
                let text = String::from_utf8_lossy(&o.stdout);
                let running = text.contains("RUNNING");
                let agent_bin = resolve_installed_agent_binary();
                let version = get_installed_agent_version(&agent_bin);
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
            installed: running
                || std::path::Path::new("/etc/systemd/system/argus-agent.service").exists(),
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

        let install_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()))
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files\ArgusSentinel"));
        let result_json = std::env::temp_dir().join(format!("argus-install-{}.json", corr_id));
        let ps_script_args = format!(
            "-NoProfile -ExecutionPolicy Bypass -File \"{}\" -LocalBinaryPath \"{}\" -InstallDir \"{}\" -CorrelationId \"{}\" -ResultJsonPath \"{}\"",
            script.display(),
            binary.display(),
            install_dir.display(),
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

        // Bounded transient-only retry with 30s deadline for PyInstaller cold-start & Named Pipe init
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        let ipc_check = retry_transient_ipc(
            30,
            std::time::Duration::from_millis(1000),
            Some(deadline),
            |_attempt| {
                invoke_host_ipc_inner(
                    IpcRequest {
                        operation: "get_service_status".to_string(),
                        params: serde_json::json!({}),
                    },
                    &corr_id,
                )
            },
        );
        if let Err((ipc_err, attempts)) = ipc_check {
            let live_svc = check_host_service();
            let action = match ipc_err.kind.as_str() {
                "access_denied" => "Named Pipe access was denied (OS error 5). Verify ArgusHostAgent pipe ACLs and run Connection Center as an interactive desktop user or Administrator.",
                "unsupported_protocol" | "malformed_response" | "request_id_mismatch" => "Host Agent IPC protocol mismatch detected. Verify bundled argus-agent.exe version matches Connection Center.",
                "auth_failed" => "IPC authentication token mismatch. Restart ArgusHostAgent or inspect C:\\ProgramData\\ArgusSentinel\\ipc_token permissions.",
                _ if !live_svc.running => "ArgusHostAgent stopped during startup. Inspect C:\\ProgramData\\ArgusSentinel\\logs\\host-agent.log and Windows Event Log.",
                _ => "Named Pipe did not become ready within 30s. Inspect C:\\ProgramData\\ArgusSentinel\\logs\\ipc.log and host-agent.log.",
            };
            let ipc_log_path = logging::default_log_dir().join("ipc.log");
            let log_exists = ipc_log_path.is_file();
            let diag_log_field = if log_exists {
                ipc_log_path.to_string_lossy().to_string()
            } else {
                format!(
                    "{} (not yet created; use Diagnostics & Logs export if unavailable)",
                    ipc_log_path.to_string_lossy()
                )
            };
            return Err(serde_json::json!({
                "correlationId": corr_id,
                "failureClass": "ipc_initialization",
                "failedStage": "ipc_initialization",
                "pipeName": ipc_err.pipe_name,
                "ipcOperation": ipc_err.ipc_operation,
                "windowsErrorCode": ipc_err.os_error_code,
                "errorSymbol": ipc_err.error_symbol,
                "attempts": attempts,
                "serviceRegistered": live_svc.installed,
                "serviceRunning": live_svc.running,
                "serviceState": if live_svc.running { "Running" } else if live_svc.installed { "Stopped" } else { "Missing" },
                "message": format!("Service is {} (attempts={}): {} ({})", if live_svc.running { "running" } else { "not running" }, attempts, ipc_err.message, ipc_err.error_symbol),
                "logDir": logging::default_log_dir().to_string_lossy(),
                "logFile": diag_log_field,
                "logFileExists": log_exists,
                "correctiveAction": action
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
            .map_err(|e| {
                format!(
                    "Failed to launch elevated Linux installer via pkexec: {}",
                    e
                )
            })?;
        if !status.success() {
            return Err("Elevated Linux service installation did not complete".to_string());
        }
        let svc = check_host_service();
        if !svc.installed || !svc.running {
            return Err(format!(
                "argus-agent.service did not reach active state: {}",
                svc.message
            ));
        }
        let ipc_check = retry_with_backoff(10, std::time::Duration::from_millis(500), |_| {
            invoke_host_ipc(IpcRequest {
                operation: "get_service_status".to_string(),
                params: serde_json::json!({}),
            })
        });
        if let Err(ipc_err) = ipc_check {
            return Err(format!(
                "Linux service is active but IPC remained unavailable: {}",
                ipc_err
            ));
        }
        Ok(svc)
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Err("Unsupported OS for Host Service installation".to_string())
    }
}

const IPC_PROTOCOL_VERSION: &str = "1.0";
const MAX_IPC_FRAME_BYTES: usize = 65536;

#[derive(Debug, Clone)]
struct IpcClientError {
    kind: String,
    pipe_name: String,
    ipc_operation: String,
    os_error_code: Option<i32>,
    error_symbol: String,
    message: String,
    transient: bool,
}

impl IpcClientError {
    fn to_diagnostic_string(&self, corr_id: &str) -> String {
        format!(
            "{} [pipe={}, op={}, kind={}, os_error={:?}, symbol={}, corr={}]",
            self.message,
            self.pipe_name,
            self.ipc_operation,
            self.kind,
            self.os_error_code,
            self.error_symbol,
            corr_id
        )
    }
}

fn classify_ipc_io_error(
    err: &std::io::Error,
    pipe_name: &str,
    ipc_operation: &str,
) -> IpcClientError {
    let raw = err.raw_os_error();
    let (kind, symbol, transient) = match (raw, err.kind()) {
        (Some(2), _) | (_, std::io::ErrorKind::NotFound) => {
            ("pipe_not_found", "ERROR_FILE_NOT_FOUND", true)
        }
        (Some(5), _) | (_, std::io::ErrorKind::PermissionDenied) => {
            ("access_denied", "ERROR_ACCESS_DENIED", false)
        }
        (Some(231), _) => ("pipe_busy", "ERROR_PIPE_BUSY", true),
        (Some(233), _) => ("broken_pipe", "ERROR_PIPE_NOT_CONNECTED", true),
        (Some(109), _) | (Some(232), _) | (_, std::io::ErrorKind::BrokenPipe) => {
            ("broken_pipe", "ERROR_BROKEN_PIPE", true)
        }
        (_, std::io::ErrorKind::UnexpectedEof) => ("server_disconnected", "UNEXPECTED_EOF", true),
        (_, std::io::ErrorKind::TimedOut) | (_, std::io::ErrorKind::WouldBlock) => {
            ("timeout", "IO_TIMEOUT", true)
        }
        _ => ("io_error", "IO_ERROR", false),
    };
    IpcClientError {
        kind: kind.to_string(),
        pipe_name: pipe_name.to_string(),
        ipc_operation: ipc_operation.to_string(),
        os_error_code: raw,
        error_symbol: symbol.to_string(),
        message: err.to_string(),
        transient,
    }
}

fn write_ipc_frame<W: Write>(
    writer: &mut W,
    payload: &str,
    pipe_name: &str,
) -> Result<(), IpcClientError> {
    let bytes = payload.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_IPC_FRAME_BYTES {
        return Err(IpcClientError {
            kind: "malformed_request".to_string(),
            pipe_name: pipe_name.to_string(),
            ipc_operation: "write".to_string(),
            os_error_code: None,
            error_symbol: "FRAME_SIZE_OUT_OF_BOUNDS".to_string(),
            message: format!(
                "IPC request size {} exceeds limit {}",
                bytes.len(),
                MAX_IPC_FRAME_BYTES
            ),
            transient: false,
        });
    }
    let len_bytes = (bytes.len() as u32).to_be_bytes();
    writer
        .write_all(&len_bytes)
        .and_then(|_| writer.write_all(bytes))
        .and_then(|_| writer.flush())
        .map_err(|e| classify_ipc_io_error(&e, pipe_name, "write"))
}

fn read_ipc_frame<R: Read>(reader: &mut R, pipe_name: &str) -> Result<String, IpcClientError> {
    let mut header = [0u8; 4];
    reader
        .read_exact(&mut header)
        .map_err(|e| classify_ipc_io_error(&e, pipe_name, "read"))?;
    let frame_len = u32::from_be_bytes(header) as usize;
    if frame_len == 0 || frame_len > MAX_IPC_FRAME_BYTES {
        return Err(IpcClientError {
            kind: "malformed_response".to_string(),
            pipe_name: pipe_name.to_string(),
            ipc_operation: "read".to_string(),
            os_error_code: None,
            error_symbol: "INVALID_FRAME_LENGTH".to_string(),
            message: format!("Invalid IPC response frame length: {}", frame_len),
            transient: false,
        });
    }
    let mut body = vec![0u8; frame_len];
    reader
        .read_exact(&mut body)
        .map_err(|e| classify_ipc_io_error(&e, pipe_name, "read"))?;
    String::from_utf8(body).map_err(|e| IpcClientError {
        kind: "malformed_response".to_string(),
        pipe_name: pipe_name.to_string(),
        ipc_operation: "read".to_string(),
        os_error_code: None,
        error_symbol: "INVALID_UTF8".to_string(),
        message: format!("Invalid UTF-8 in IPC response: {}", e),
        transient: false,
    })
}

fn validate_ipc_response_json(
    raw_resp: &str,
    expected_request_id: &str,
    pipe_name: &str,
) -> Result<serde_json::Value, IpcClientError> {
    let parsed: serde_json::Value = serde_json::from_str(raw_resp).map_err(|e| IpcClientError {
        kind: "malformed_response".to_string(),
        pipe_name: pipe_name.to_string(),
        ipc_operation: "validate".to_string(),
        os_error_code: None,
        error_symbol: "INVALID_JSON".to_string(),
        message: format!("Invalid JSON response from Host Service IPC: {}", e),
        transient: false,
    })?;

    let proto = parsed
        .get("protocolVersion")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if proto != IPC_PROTOCOL_VERSION {
        return Err(IpcClientError {
            kind: "unsupported_protocol".to_string(),
            pipe_name: pipe_name.to_string(),
            ipc_operation: "validate".to_string(),
            os_error_code: None,
            error_symbol: "UNSUPPORTED_PROTOCOL".to_string(),
            message: format!("Unsupported IPC protocolVersion '{}'", proto),
            transient: false,
        });
    }

    let resp_req_id = parsed
        .get("requestId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if resp_req_id != expected_request_id {
        return Err(IpcClientError {
            kind: "request_id_mismatch".to_string(),
            pipe_name: pipe_name.to_string(),
            ipc_operation: "validate".to_string(),
            os_error_code: None,
            error_symbol: "REQUEST_ID_MISMATCH".to_string(),
            message: format!(
                "IPC requestId mismatch: expected '{}', got '{}'",
                expected_request_id, resp_req_id
            ),
            transient: false,
        });
    }

    if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
        let err_code = parsed
            .pointer("/error/code")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let err_text = parsed
            .get("error")
            .and_then(|v| v.as_str())
            .or_else(|| parsed.pointer("/error/message").and_then(|v| v.as_str()))
            .unwrap_or("");
        if err_code.eq_ignore_ascii_case("UNAUTHORIZED")
            || err_text.to_lowercase().contains("unauthorized")
        {
            return Err(IpcClientError {
                kind: "auth_failed".to_string(),
                pipe_name: pipe_name.to_string(),
                ipc_operation: "validate".to_string(),
                os_error_code: None,
                error_symbol: "UNAUTHORIZED".to_string(),
                message: err_text.to_string(),
                transient: false,
            });
        }
    }

    Ok(parsed)
}

fn retry_transient_ipc<T, F>(
    max_attempts: usize,
    delay: std::time::Duration,
    deadline: Option<std::time::Instant>,
    mut op: F,
) -> Result<T, (IpcClientError, usize)>
where
    F: FnMut(usize) -> Result<T, IpcClientError>,
{
    let limit = max_attempts.max(1);
    let mut attempts = 0usize;
    loop {
        attempts += 1;
        match op(attempts) {
            Ok(v) => return Ok(v),
            Err(err) => {
                let expired = deadline
                    .map(|d| std::time::Instant::now() >= d)
                    .unwrap_or(false);
                if !err.transient || attempts >= limit || expired {
                    return Err((err, attempts));
                }
                if !delay.is_zero() {
                    std::thread::sleep(delay);
                }
            }
        }
    }
}

fn invoke_host_ipc_inner(
    req: IpcRequest,
    corr_id: &str,
) -> Result<serde_json::Value, IpcClientError> {
    #[cfg(target_os = "windows")]
    let endpoint = r"\\.\pipe\argus-sentinel-agent";
    #[cfg(not(target_os = "windows"))]
    let endpoint = "/run/argus-agent/argus.sock";

    if !ALLOWED_IPC_OPS.contains(&req.operation.as_str()) {
        logging::write_event(
            "ipc",
            "WARNING",
            "connection-center",
            &req.operation,
            corr_id,
            "rejected",
            "Rejected non-allowlisted IPC operation",
            Some("FORBIDDEN_IPC_OP"),
        );
        return Err(IpcClientError {
            kind: "forbidden_operation".to_string(),
            pipe_name: endpoint.to_string(),
            ipc_operation: "validate".to_string(),
            os_error_code: None,
            error_symbol: "FORBIDDEN_IPC_OP".to_string(),
            message: format!("IPC operation '{}' is not in allowlist", req.operation),
            transient: false,
        });
    }

    let token = read_ipc_token().map_err(|e| IpcClientError {
        kind: "token_unavailable".to_string(),
        pipe_name: endpoint.to_string(),
        ipc_operation: "connect".to_string(),
        os_error_code: None,
        error_symbol: "IPC_TOKEN_ERROR".to_string(),
        message: e,
        transient: true,
    })?;

    let req_id = format!("req-{}-{}", logging::iso_now(), req.operation);
    let payload = serde_json::json!({
        "protocolVersion": IPC_PROTOCOL_VERSION,
        "requestId": req_id,
        "correlationId": corr_id,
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
            .open(endpoint)
            .map_err(|e| classify_ipc_io_error(&e, endpoint, "connect"))?;
        write_ipc_frame(&mut pipe, &payload, endpoint)?;
        read_ipc_frame(&mut pipe, endpoint)?
    };

    #[cfg(target_os = "linux")]
    let raw_resp = {
        use std::os::unix::net::UnixStream;
        let mut stream = UnixStream::connect(endpoint)
            .map_err(|e| classify_ipc_io_error(&e, endpoint, "connect"))?;
        let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
        let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(5)));
        write_ipc_frame(&mut stream, &payload, endpoint)?;
        read_ipc_frame(&mut stream, endpoint)?
    };

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let raw_resp = String::new();

    let parsed = validate_ipc_response_json(&raw_resp, &req_id, endpoint)?;
    logging::write_event(
        "ipc",
        "DEBUG",
        "connection-center",
        &req.operation,
        corr_id,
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
fn invoke_host_ipc(req: IpcRequest) -> Result<serde_json::Value, String> {
    let corr_id = format!("ipc-{}", logging::iso_now());
    let op_name = req.operation.clone();
    let res = retry_transient_ipc(3, std::time::Duration::from_millis(150), None, |_| {
        invoke_host_ipc_inner(
            IpcRequest {
                operation: op_name.clone(),
                params: req.params.clone(),
            },
            &corr_id,
        )
    });
    res.map_err(|(err, _attempts)| {
        let diag = err.to_diagnostic_string(&corr_id);
        logging::write_event(
            "ipc",
            "ERROR",
            "connection-center",
            &op_name,
            &corr_id,
            "failed",
            &diag,
            Some(&err.error_symbol),
        );
        diag
    })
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
    if let Err(err) = logging::ensure_log_dir_initialized() {
        eprintln!("[argus-log-startup] {}", err);
    }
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

    struct ChunkedPipe {
        data: Vec<u8>,
        pos: usize,
        max_chunk: usize,
    }

    impl Read for ChunkedPipe {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.pos >= self.data.len() {
                return Ok(0);
            }
            let n = (self.data.len() - self.pos)
                .min(self.max_chunk)
                .min(buf.len());
            buf[..n].copy_from_slice(&self.data[self.pos..self.pos + n]);
            self.pos += n;
            Ok(n)
        }
    }

    #[test]
    fn framed_ipc_handles_partial_reads_and_rejects_oversized() {
        let payload = r#"{"protocolVersion":"1.0","requestId":"r1","ok":true,"operation":"get_service_status"}"#;
        let mut framed = Vec::new();
        write_ipc_frame(&mut framed, payload, "test-pipe").unwrap();
        let mut reader = ChunkedPipe {
            data: framed,
            pos: 0,
            max_chunk: 3,
        };
        let decoded = read_ipc_frame(&mut reader, "test-pipe").unwrap();
        assert_eq!(decoded, payload);

        let oversized_hdr = (MAX_IPC_FRAME_BYTES as u32 + 1).to_be_bytes().to_vec();
        let mut bad_reader = std::io::Cursor::new(oversized_hdr);
        let err = read_ipc_frame(&mut bad_reader, "test-pipe").unwrap_err();
        assert_eq!(err.kind, "malformed_response");
    }

    #[test]
    fn classifies_ipc_errors_and_skips_retry_on_permanent_errors() {
        let e233 = std::io::Error::from_raw_os_error(233);
        let c233 = classify_ipc_io_error(&e233, "pipe", "read");
        assert_eq!(c233.error_symbol, "ERROR_PIPE_NOT_CONNECTED");
        assert!(c233.transient);

        let e5 = std::io::Error::from_raw_os_error(5);
        let c5 = classify_ipc_io_error(&e5, "pipe", "connect");
        assert_eq!(c5.kind, "access_denied");
        assert!(!c5.transient);

        let mut perm_attempts = 0usize;
        let perm_res =
            retry_transient_ipc::<(), _>(5, std::time::Duration::from_millis(0), None, |a| {
                perm_attempts = a;
                Err(c5.clone())
            });
        assert!(perm_res.is_err());
        assert_eq!(perm_attempts, 1);

        let mut trans_attempts = 0usize;
        let trans_res = retry_transient_ipc(5, std::time::Duration::from_millis(0), None, |a| {
            trans_attempts = a;
            if a < 3 {
                Err(c233.clone())
            } else {
                Ok("ok")
            }
        });
        assert_eq!(trans_res.unwrap(), "ok");
        assert_eq!(trans_attempts, 3);
    }

    #[test]
    fn validates_protocol_version_and_request_id() {
        let wrong_proto = r#"{"protocolVersion":"2.0","requestId":"r1","ok":true}"#;
        let err_proto = validate_ipc_response_json(wrong_proto, "r1", "pipe").unwrap_err();
        assert_eq!(err_proto.kind, "unsupported_protocol");

        let wrong_id = r#"{"protocolVersion":"1.0","requestId":"other","ok":true}"#;
        let err_id = validate_ipc_response_json(wrong_id, "r1", "pipe").unwrap_err();
        assert_eq!(err_id.kind, "request_id_mismatch");
    }
}
