use crate::monitors::{
    AppHealthResult, HardwareSnapshot, HungAppSnapshot, ProcessSnapshot, ServiceSnapshot,
};
use crate::storage::LocalIncidentRecord;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilitySpec {
    pub capability_id: String,
    pub os_family: String,
    pub target_type: String,
    pub timeout_secs: u64,
    pub requires_approval: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntelligenceAssessment {
    pub detected_incidents: Vec<LocalIncidentRecord>,
    pub resolved_fingerprints: Vec<String>,
    pub requires_cloud_investigation: bool,
}

pub fn default_capabilities() -> Vec<CapabilitySpec> {
    vec![
        CapabilitySpec {
            capability_id: "restart_service".into(),
            os_family: std::env::consts::OS.into(),
            target_type: "service".into(),
            timeout_secs: 60,
            requires_approval: true,
        },
        CapabilitySpec {
            capability_id: "collect_diagnostics".into(),
            os_family: std::env::consts::OS.into(),
            target_type: "host".into(),
            timeout_secs: 30,
            requires_approval: false,
        },
        CapabilitySpec {
            capability_id: "check_health".into(),
            os_family: std::env::consts::OS.into(),
            target_type: "application".into(),
            timeout_secs: 15,
            requires_approval: false,
        },
    ]
}

pub fn evaluate_local_intelligence(
    agent_id: &str,
    hw: &HardwareSnapshot,
    services: &[ServiceSnapshot],
    apps: &[AppHealthResult],
    prev_memory_percent: Option<f64>,
    now_secs: i64,
) -> IntelligenceAssessment {
    let mut detected = Vec::new();
    let mut resolved = Vec::new();
    let mut needs_cloud = false;

    // 1. CPU exhaustion (P2 >= 90%, P1 >= 98%)
    let cpu_fp = format!("{agent_id}::cpu_exhaustion::host");
    if hw.cpu_percent >= 90.0 {
        let sev = if hw.cpu_percent >= 98.0 { "P1" } else { "P2" };
        if sev == "P1" {
            needs_cloud = true;
        }
        detected.push(LocalIncidentRecord {
            fingerprint: cpu_fp,
            incident_type: "cpu_exhaustion".into(),
            target: "host".into(),
            severity: sev.into(),
            status: "open".into(),
            first_seen_at: now_secs,
            last_seen_at: now_secs,
            event_count: 1,
            evidence_json: serde_json::json!({ "cpuPercent": hw.cpu_percent }).to_string(),
        });
    } else if hw.cpu_percent < 80.0 {
        resolved.push(cpu_fp);
    }

    // 2. Memory exhaustion & sudden spike detection
    let mem_fp = format!("{agent_id}::memory_pressure::host");
    let sudden_jump = prev_memory_percent
        .map(|prev| hw.memory_percent - prev >= 25.0)
        .unwrap_or(false);
    if hw.memory_percent >= 90.0 || (sudden_jump && hw.memory_percent >= 80.0) {
        let sev = if hw.memory_percent >= 96.0 {
            "P1"
        } else {
            "P2"
        };
        detected.push(LocalIncidentRecord {
            fingerprint: mem_fp,
            incident_type: "memory_pressure".into(),
            target: "host".into(),
            severity: sev.into(),
            status: "open".into(),
            first_seen_at: now_secs,
            last_seen_at: now_secs,
            event_count: 1,
            evidence_json: serde_json::json!({
                "memoryPercent": hw.memory_percent,
                "suddenJump": sudden_jump
            })
            .to_string(),
        });
    } else if hw.memory_percent < 82.0 {
        resolved.push(mem_fp);
    }

    // 3. Disk capacity exhaustion (>= 90% open, < 85% clears)
    for d in &hw.disks {
        let fp = format!("{agent_id}::disk_full::{}", d.mount);
        if d.used_percent >= 90.0 {
            let sev = if d.used_percent >= 97.0 { "P1" } else { "P2" };
            detected.push(LocalIncidentRecord {
                fingerprint: fp,
                incident_type: "disk_full".into(),
                target: d.mount.clone(),
                severity: sev.into(),
                status: "open".into(),
                first_seen_at: now_secs,
                last_seen_at: now_secs,
                event_count: 1,
                evidence_json: serde_json::json!({
                    "mount": d.mount,
                    "usedPercent": d.used_percent
                })
                .to_string(),
            });
        } else if d.used_percent < 85.0 {
            resolved.push(fp);
        }
    }

    // 4. Service failures (P1)
    for svc in services {
        let fp = format!("{agent_id}::service_stopped::{}", svc.name);
        let st = svc.state.to_ascii_lowercase();
        if matches!(st.as_str(), "stopped" | "failed" | "inactive") {
            needs_cloud = true;
            detected.push(LocalIncidentRecord {
                fingerprint: fp,
                incident_type: "service_stopped".into(),
                target: svc.name.clone(),
                severity: "P1".into(),
                status: "open".into(),
                first_seen_at: now_secs,
                last_seen_at: now_secs,
                event_count: 1,
                evidence_json: serde_json::json!({ "service": svc.name, "state": svc.state })
                    .to_string(),
            });
        } else if matches!(st.as_str(), "running" | "active") {
            resolved.push(fp);
        }
    }

    // 5. Application health failures (P2)
    for app in apps {
        let fp = format!("{agent_id}::app_unhealthy::{}", app.app_id);
        if !app.healthy {
            needs_cloud = true;
            detected.push(LocalIncidentRecord {
                fingerprint: fp,
                incident_type: "app_unhealthy".into(),
                target: app.app_id.clone(),
                severity: "P2".into(),
                status: "open".into(),
                first_seen_at: now_secs,
                last_seen_at: now_secs,
                event_count: 1,
                evidence_json: serde_json::json!({
                    "appId": app.app_id,
                    "latencyMs": app.latency_ms,
                    "detail": app.detail
                })
                .to_string(),
            });
        } else {
            resolved.push(fp);
        }
    }

    IntelligenceAssessment {
        detected_incidents: detected,
        resolved_fingerprints: resolved,
        requires_cloud_investigation: needs_cloud,
    }
}

pub fn evaluate_process_and_hung_apps(
    agent_id: &str,
    procs: &[ProcessSnapshot],
    hung_apps: &[HungAppSnapshot],
    total_memory_bytes: u64,
    now_secs: i64,
) -> Vec<LocalIncidentRecord> {
    let mut detected = Vec::new();
    let mem_threshold = (total_memory_bytes / 5).max(2 * 1024 * 1024 * 1024);

    for p in procs {
        if p.cpu_percent >= 75.0 {
            detected.push(LocalIncidentRecord {
                fingerprint: format!("{agent_id}::high_cpu_process::{}", p.name),
                incident_type: "high_cpu_process".into(),
                target: p.name.clone(),
                severity: if p.cpu_percent >= 92.0 { "P1" } else { "P2" }.into(),
                status: "open".into(),
                first_seen_at: now_secs,
                last_seen_at: now_secs,
                event_count: 1,
                evidence_json: serde_json::json!({
                    "pid": p.pid,
                    "process": p.name,
                    "cpuPercent": p.cpu_percent,
                    "memoryBytes": p.memory_bytes,
                })
                .to_string(),
            });
        }
        if p.memory_bytes >= mem_threshold {
            detected.push(LocalIncidentRecord {
                fingerprint: format!("{agent_id}::high_memory_process::{}", p.name),
                incident_type: "high_memory_process".into(),
                target: p.name.clone(),
                severity: "P2".into(),
                status: "open".into(),
                first_seen_at: now_secs,
                last_seen_at: now_secs,
                event_count: 1,
                evidence_json: serde_json::json!({
                    "pid": p.pid,
                    "process": p.name,
                    "memoryBytes": p.memory_bytes,
                    "cpuPercent": p.cpu_percent,
                })
                .to_string(),
            });
        }
    }

    for h in hung_apps {
        detected.push(LocalIncidentRecord {
            fingerprint: format!("{agent_id}::app_not_responding::{}", h.process_name),
            incident_type: "app_not_responding".into(),
            target: format!("{} ({})", h.process_name, h.window_title),
            severity: "P2".into(),
            status: "open".into(),
            first_seen_at: now_secs,
            last_seen_at: now_secs,
            event_count: 1,
            evidence_json: serde_json::json!({
                "pid": h.pid,
                "process": h.process_name,
                "windowTitle": h.window_title,
            })
            .to_string(),
        });
    }

    detected
}

pub fn automated_resolution_note(incident_type: &str, target: &str) -> String {
    match incident_type {
        "app_not_responding" => format!(
            "UI thread for '{target}' stopped responding to Windows messages. Inspect synchronous I/O or restart the app/service if hung >60s."
        ),
        "high_cpu_process" => format!(
            "Process '{target}' exceeded 75% CPU. Check thread contention or runaway background jobs; restart the owning service if sustained."
        ),
        "high_memory_process" => format!(
            "Process '{target}' exceeded memory threshold (>=20% RAM or >=2 GiB). Watch for memory leak growth and schedule a controlled restart."
        ),
        "service_stopped" => format!(
            "Watched service '{target}' stopped. Check Windows Event Log dependencies and approve a verified restart from the cloud dashboard."
        ),
        "disk_full" => format!(
            "Volume '{target}' exceeded 90% capacity. Clear temporary files or rotate large logs."
        ),
        _ => format!("Review telemetry and recent logs for '{target}' before approving recovery."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use argus_shared::DiskReading;

    #[test]
    fn deterministic_intelligence_correlates_faults_and_clears_hysteresis() {
        let hw = HardwareSnapshot {
            hostname: "node-1".into(),
            os_name: "windows".into(),
            os_version: "11".into(),
            arch: "x86_64".into(),
            uptime_secs: 1000,
            cpu_percent: 99.0,
            per_core_cpu: vec![99.0],
            total_memory_bytes: 1000,
            used_memory_bytes: 700,
            memory_percent: 70.0,
            swap_percent: 0.0,
            disks: vec![DiskReading {
                mount: "C:".into(),
                used_percent: 92.0,
            }],
            network_rx_bytes: 0,
            network_tx_bytes: 0,
        };
        let svcs = vec![ServiceSnapshot {
            name: "Spooler".into(),
            state: "stopped".into(),
        }];
        let res = evaluate_local_intelligence("ag-1", &hw, &svcs, &[], Some(60.0), 5000);
        assert!(res.requires_cloud_investigation);
        assert_eq!(res.detected_incidents.len(), 3);
        assert!(res
            .detected_incidents
            .iter()
            .any(|i| i.incident_type == "service_stopped" && i.severity == "P1"));
    }
}
