use serde::{Deserialize, Serialize};
use std::process::Command;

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
    "get_agent_diagnostics",
    "check_updates",
    "request_safe_service_restart",
];

#[tauri::command]
fn detect_system() -> SystemInfo {
    let os = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let supported = matches!(os.as_str(), "windows" | "linux");
    let hostname = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown-host".to_string());

    #[cfg(target_os = "windows")]
    let webview2_available = true; // Validated by NSIS/MSI bootstrapper at install time
    #[cfg(not(target_os = "windows"))]
    let webview2_available = true;

    SystemInfo {
        os,
        arch,
        supported,
        hostname,
        webview2_available,
    }
}

#[tauri::command]
fn check_host_service() -> ServiceStatus {
    #[cfg(target_os = "windows")]
    {
        let out = Command::new("sc.exe").args(["query", "ArgusHostAgent"]).output();
        match out {
            Ok(o) if o.status.success() => {
                let text = String::from_utf8_lossy(&o.stdout);
                let running = text.contains("RUNNING");
                ServiceStatus {
                    installed: true,
                    running,
                    version: "1.0.0".to_string(),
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
    }
    #[cfg(target_os = "linux")]
    {
        let out = Command::new("systemctl")
            .args(["is-active", "argus-agent.service"])
            .output();
        let running = matches!(out, Ok(ref o) if o.status.success());
        ServiceStatus {
            installed: running || std::path::Path::new("/etc/systemd/system/argus-agent.service").exists(),
            running,
            version: "1.0.0".to_string(),
            ipc_endpoint: "/run/argus-agent/argus.sock".to_string(),
            healthy: running,
            message: if running {
                "argus-agent.service is active".to_string()
            } else {
                "argus-agent.service is not active".to_string()
            },
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        ServiceStatus {
            installed: false,
            running: false,
            version: "".to_string(),
            ipc_endpoint: "".to_string(),
            healthy: false,
            message: "Unsupported OS".to_string(),
        }
    }
}

#[tauri::command]
fn invoke_host_ipc(req: IpcRequest) -> Result<serde_json::Value, String> {
    if !ALLOWED_IPC_OPS.contains(&req.operation.as_str()) {
        return Err(format!("IPC operation '{}' is not in allowlist", req.operation));
    }
    Ok(serde_json::json!({
        "ok": true,
        "operation": req.operation,
        "params": req.params
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            detect_system,
            check_host_service,
            invoke_host_ipc
        ])
        .run(tauri::generate_context!())
        .expect("error while running Argus Sentinel Connection Center");
}
