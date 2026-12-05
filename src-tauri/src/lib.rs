use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Command;
use tauri::Manager;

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
    let webview2_available = Command::new("reg")
        .args([
            "query",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
            "/v",
            "pv",
        ])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
        || Command::new("reg")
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
fn install_host_service(app: tauri::AppHandle) -> Result<ServiceStatus, String> {
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|e| format!("Failed to locate bundled resources: {}", e))?;

    #[cfg(target_os = "windows")]
    {
        let script = resource_dir.join("install-argus.ps1");
        let binary = resource_dir.join("argus-agent.exe");
        let ps_args = format!(
            "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File \"{}\" -LocalBinaryPath \"{}\"'",
            script.display(),
            binary.display()
        );
        let status = Command::new("powershell.exe")
            .args(["-NoProfile", "-Command", &ps_args])
            .status()
            .map_err(|e| format!("Failed to launch elevated Windows installer: {}", e))?;
        if !status.success() {
            return Err("Elevated Windows service installation did not complete".to_string());
        }
        Ok(check_host_service())
    }

    #[cfg(target_os = "linux")]
    {
        let script = resource_dir.join("install-argus.sh");
        let binary = resource_dir.join("argus-agent");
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
        Ok(check_host_service())
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        Err("Unsupported OS for Host Service installation".to_string())
    }
}

#[tauri::command]
fn invoke_host_ipc(req: IpcRequest) -> Result<serde_json::Value, String> {
    if !ALLOWED_IPC_OPS.contains(&req.operation.as_str()) {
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
            .map_err(|e| format!("Failed to connect to Host Service Named Pipe: {}", e))?;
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

    serde_json::from_str::<serde_json::Value>(&raw_resp)
        .map_err(|e| format!("Invalid JSON response from Host Service IPC: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            detect_system,
            check_host_service,
            install_host_service,
            invoke_host_ipc
        ])
        .run(tauri::generate_context!())
        .expect("error while running Argus Sentinel Connection Center");
}
