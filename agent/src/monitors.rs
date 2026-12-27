use argus_shared::DiskReading;
use serde::{Deserialize, Serialize};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};
use sysinfo::{Disks, Networks, System};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareSnapshot {
    pub hostname: String,
    pub os_name: String,
    pub os_version: String,
    pub arch: String,
    pub uptime_secs: u64,
    pub cpu_percent: f64,
    pub per_core_cpu: Vec<f32>,
    pub total_memory_bytes: u64,
    pub used_memory_bytes: u64,
    pub memory_percent: f64,
    pub swap_percent: f64,
    pub disks: Vec<DiskReading>,
    pub network_rx_bytes: u64,
    pub network_tx_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessSnapshot {
    pub pid: u32,
    pub name: String,
    pub cpu_percent: f32,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceSnapshot {
    pub name: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppHealthResult {
    pub app_id: String,
    pub healthy: bool,
    pub latency_ms: u64,
    pub detail: String,
}

pub fn collect_hardware_and_processes(
    top_n_processes: usize,
) -> (HardwareSnapshot, Vec<ProcessSnapshot>) {
    let mut sys = System::new_all();
    sys.refresh_all();

    let cpu_percent = sys.global_cpu_usage() as f64;
    let per_core_cpu = sys.cpus().iter().map(|c| c.cpu_usage()).collect();
    let total_mem = sys.total_memory().max(1);
    let used_mem = sys.used_memory();
    let memory_percent = (used_mem as f64 / total_mem as f64) * 100.0;
    let total_swap = sys.total_swap();
    let swap_percent = if total_swap > 0 {
        (sys.used_swap() as f64 / total_swap as f64) * 100.0
    } else {
        0.0
    };

    let disks = Disks::new_with_refreshed_list()
        .list()
        .iter()
        .map(|d| {
            let total = d.total_space().max(1) as f64;
            let avail = d.available_space() as f64;
            DiskReading {
                mount: d.mount_point().to_string_lossy().to_string(),
                used_percent: ((total - avail) / total) * 100.0,
            }
        })
        .collect();

    let networks = Networks::new_with_refreshed_list();
    let (rx, tx) = networks
        .list()
        .values()
        .fold((0u64, 0u64), |(acc_rx, acc_tx), n| {
            (acc_rx + n.total_received(), acc_tx + n.total_transmitted())
        });

    let mut procs: Vec<ProcessSnapshot> = sys
        .processes()
        .iter()
        .map(|(pid, p)| ProcessSnapshot {
            pid: pid.as_u32(),
            name: p.name().to_string_lossy().to_string(),
            cpu_percent: p.cpu_usage(),
            memory_bytes: p.memory(),
        })
        .collect();
    procs.sort_by_key(|a| std::cmp::Reverse(a.memory_bytes));
    procs.truncate(top_n_processes);

    let hw = HardwareSnapshot {
        hostname: System::host_name().unwrap_or_else(|| "unknown".into()),
        os_name: System::name().unwrap_or_else(|| std::env::consts::OS.into()),
        os_version: System::os_version().unwrap_or_else(|| "unknown".into()),
        arch: std::env::consts::ARCH.to_string(),
        uptime_secs: System::uptime(),
        cpu_percent,
        per_core_cpu,
        total_memory_bytes: total_mem,
        used_memory_bytes: used_mem,
        memory_percent,
        swap_percent,
        disks,
        network_rx_bytes: rx,
        network_tx_bytes: tx,
    };

    (hw, procs)
}

pub fn check_tcp_endpoint(app_id: &str, addr: &str, timeout: Duration) -> AppHealthResult {
    let start = Instant::now();
    let parsed: Result<SocketAddr, _> = addr.parse();
    match parsed {
        Ok(sock) => match TcpStream::connect_timeout(&sock, timeout) {
            Ok(_) => AppHealthResult {
                app_id: app_id.to_string(),
                healthy: true,
                latency_ms: start.elapsed().as_millis() as u64,
                detail: format!("TCP {addr} reachable"),
            },
            Err(e) => AppHealthResult {
                app_id: app_id.to_string(),
                healthy: false,
                latency_ms: start.elapsed().as_millis() as u64,
                detail: format!("TCP {addr} unreachable: {e}"),
            },
        },
        Err(e) => AppHealthResult {
            app_id: app_id.to_string(),
            healthy: false,
            latency_ms: 0,
            detail: format!("Invalid socket address '{addr}': {e}"),
        },
    }
}

#[cfg(target_os = "windows")]
pub fn query_watched_services(names: &[String]) -> Vec<ServiceSnapshot> {
    names
        .iter()
        .map(|name| {
            let out = std::process::Command::new("sc.exe")
                .args(["query", name])
                .output();
            let state = match out {
                Ok(o) => {
                    let text = String::from_utf8_lossy(&o.stdout);
                    if text.contains("RUNNING") {
                        "running".to_string()
                    } else if text.contains("STOPPED") {
                        "stopped".to_string()
                    } else {
                        "unknown".to_string()
                    }
                }
                Err(_) => "unknown".to_string(),
            };
            ServiceSnapshot {
                name: name.clone(),
                state,
            }
        })
        .collect()
}

#[cfg(not(target_os = "windows"))]
pub fn query_watched_services(names: &[String]) -> Vec<ServiceSnapshot> {
    names
        .iter()
        .map(|name| {
            let out = std::process::Command::new("systemctl")
                .args(["is-active", name])
                .output();
            let state = match out {
                Ok(o) => String::from_utf8_lossy(&o.stdout).trim().to_string(),
                Err(_) => "unknown".to_string(),
            };
            ServiceSnapshot {
                name: name.clone(),
                state,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_real_hardware_and_processes_without_args() {
        let (hw, procs) = collect_hardware_and_processes(5);
        assert!(!hw.hostname.is_empty());
        assert!(hw.total_memory_bytes > 0);
        assert!(procs.len() <= 5);
    }
}
