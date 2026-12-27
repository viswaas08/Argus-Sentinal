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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HungAppSnapshot {
    pub pid: u32,
    pub process_name: String,
    pub window_title: String,
}

pub fn collect_hardware_and_processes(
    top_n_processes: usize,
) -> (HardwareSnapshot, Vec<ProcessSnapshot>) {
    let mut sys = System::new_all();
    // sysinfo requires two CPU refreshes separated by at least ~200ms to compute non-zero CPU%.
    std::thread::sleep(Duration::from_millis(250));
    sys.refresh_cpu_usage();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.refresh_memory();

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

    let mut all_procs: Vec<ProcessSnapshot> = sys
        .processes()
        .iter()
        .map(|(pid, p)| ProcessSnapshot {
            pid: pid.as_u32(),
            name: p.name().to_string_lossy().to_string(),
            cpu_percent: p.cpu_usage(),
            memory_bytes: p.memory(),
        })
        .collect();
    // Merge top memory consumers and top CPU consumers so neither is hidden.
    all_procs.sort_by(|a, b| {
        b.cpu_percent
            .partial_cmp(&a.cpu_percent)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.memory_bytes.cmp(&a.memory_bytes))
    });
    let mut procs = Vec::with_capacity(top_n_processes);
    for p in all_procs.iter().take(top_n_processes.div_ceil(2)) {
        procs.push(p.clone());
    }
    all_procs.sort_by_key(|a| std::cmp::Reverse(a.memory_bytes));
    for p in all_procs {
        if procs.len() >= top_n_processes {
            break;
        }
        if !procs.iter().any(|existing| existing.pid == p.pid) {
            procs.push(p);
        }
    }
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
            let state = match crate::win_scm::query_service_state(name) {
                Ok(s) => s.to_ascii_lowercase(),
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

#[cfg(target_os = "windows")]
pub fn detect_hung_windows(procs: &[ProcessSnapshot]) -> Vec<HungAppSnapshot> {
    use std::collections::HashMap;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsHungAppWindow, IsWindowVisible,
    };

    struct EnumState<'a> {
        proc_names: HashMap<u32, &'a str>,
        hung: Vec<HungAppSnapshot>,
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        if !IsHungAppWindow(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }
        let mut title_buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, &mut title_buf);
        if len <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&title_buf[..len as usize]);
        let state = &mut *(lparam.0 as *mut EnumState<'_>);
        if !state.hung.iter().any(|h| h.pid == pid && h.window_title == title) {
            let process_name = state
                .proc_names
                .get(&pid)
                .copied()
                .unwrap_or("unknown.exe")
                .to_string();
            state.hung.push(HungAppSnapshot {
                pid,
                process_name,
                window_title: title,
            });
        }
        BOOL(1)
    }

    let proc_names = procs
        .iter()
        .map(|p| (p.pid, p.name.as_str()))
        .collect::<HashMap<_, _>>();
    let mut state = EnumState {
        proc_names,
        hung: Vec::new(),
    };
    // SAFETY: state lives on stack for the duration of synchronous EnumWindows.
    unsafe {
        let _ = EnumWindows(
            Some(enum_cb),
            LPARAM(&mut state as *mut EnumState<'_> as isize),
        );
    }
    state.hung
}

#[cfg(not(target_os = "windows"))]
pub fn detect_hung_windows(_procs: &[ProcessSnapshot]) -> Vec<HungAppSnapshot> {
    Vec::new()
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
        let _hung = detect_hung_windows(&procs);
    }
}
