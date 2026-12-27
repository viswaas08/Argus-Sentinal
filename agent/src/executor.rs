use argus_shared::{is_denied_windows_service, RemoteCommand};
use std::collections::BTreeSet;
use std::time::Duration;
use thiserror::Error;

use crate::queue::AgentStore;

#[derive(Debug, Error)]
pub enum ExecError {
    #[error("command rejected: {0}")]
    Rejected(String),
    #[error("duplicate command '{0}' already persisted")]
    Duplicate(String),
    #[error("service restart failed: {0}")]
    Failed(String),
    #[error("store error: {0}")]
    Store(#[from] crate::queue::QueueError),
}

pub fn validate_command(
    cmd: &RemoteCommand,
    expected_agent_id: &str,
    approved_services: &BTreeSet<String>,
    now_iso: &str,
) -> Result<(), ExecError> {
    if cmd.agent_id != expected_agent_id {
        return Err(ExecError::Rejected("agentId mismatch".into()));
    }
    if cmd.approved_by_uid.trim().is_empty() {
        return Err(ExecError::Rejected("missing approver".into()));
    }
    if cmd.action != "restart_service" {
        return Err(ExecError::Rejected(format!(
            "unsupported action '{}'",
            cmd.action
        )));
    }
    if cmd.expires_at.as_str() <= now_iso {
        return Err(ExecError::Rejected("command expired".into()));
    }
    if is_denied_windows_service(&cmd.target) {
        return Err(ExecError::Rejected(format!(
            "target '{}' is on critical Windows service denylist",
            cmd.target
        )));
    }
    if !approved_services
        .iter()
        .any(|s| s.eq_ignore_ascii_case(&cmd.target))
    {
        return Err(ExecError::Rejected(format!(
            "target '{}' is not in locally approved watched services",
            cmd.target
        )));
    }
    Ok(())
}

pub trait ServiceController {
    fn query_state(&self, name: &str) -> Result<String, String>;
    fn stop_service(&self, name: &str) -> Result<(), String>;
    fn start_service(&self, name: &str) -> Result<(), String>;
}

pub struct WindowsScController;

impl ServiceController for WindowsScController {
    fn query_state(&self, name: &str) -> Result<String, String> {
        let out = std::process::Command::new("sc.exe")
            .args(["query", name])
            .output()
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if line.contains("STATE") {
                if line.contains("RUNNING") {
                    return Ok("RUNNING".into());
                }
                if line.contains("STOPPED") {
                    return Ok("STOPPED".into());
                }
            }
        }
        if !out.status.success() {
            return Err(format!("sc query exited with {:?}", out.status.code()));
        }
        Ok("UNKNOWN".into())
    }

    fn stop_service(&self, name: &str) -> Result<(), String> {
        let out = std::process::Command::new("sc.exe")
            .args(["stop", name])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stdout).to_string();
            if !msg.contains("1062") {
                return Err(format!(
                    "sc stop failed ({:?}): {}",
                    out.status.code(),
                    msg.trim()
                ));
            }
        }
        Ok(())
    }

    fn start_service(&self, name: &str) -> Result<(), String> {
        let out = std::process::Command::new("sc.exe")
            .args(["start", name])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stdout).to_string();
            return Err(format!(
                "sc start failed ({:?}): {}",
                out.status.code(),
                msg.trim()
            ));
        }
        Ok(())
    }
}

/// Executes a validated restart: persists command ID first, stops & waits up to 30s for STOPPED,
/// starts & waits up to 30s for RUNNING. Never retries a restart by itself.
#[allow(clippy::too_many_arguments)]
pub fn execute_restart_command(
    store: &AgentStore,
    ctrl: &dyn ServiceController,
    cmd: &RemoteCommand,
    expected_agent_id: &str,
    approved_services: &BTreeSet<String>,
    now_iso: &str,
    poll_interval: Duration,
    max_wait: Duration,
) -> Result<(), ExecError> {
    validate_command(cmd, expected_agent_id, approved_services, now_iso)?;
    if !store.record_command_if_new(&cmd.command_id)? {
        return Err(ExecError::Duplicate(cmd.command_id.clone()));
    }

    ctrl.stop_service(&cmd.target).map_err(ExecError::Failed)?;
    wait_for_state(ctrl, &cmd.target, "STOPPED", poll_interval, max_wait)?;

    ctrl.start_service(&cmd.target).map_err(ExecError::Failed)?;
    wait_for_state(ctrl, &cmd.target, "RUNNING", poll_interval, max_wait)?;
    Ok(())
}

fn wait_for_state(
    ctrl: &dyn ServiceController,
    name: &str,
    desired: &str,
    poll_interval: Duration,
    max_wait: Duration,
) -> Result<(), ExecError> {
    let start = std::time::Instant::now();
    loop {
        match ctrl.query_state(name) {
            Ok(st) if st == desired => return Ok(()),
            Ok(_) => {}
            Err(e) => return Err(ExecError::Failed(e)),
        }
        if start.elapsed() >= max_wait {
            return Err(ExecError::Failed(format!(
                "timed out waiting for '{name}' to reach {desired}"
            )));
        }
        std::thread::sleep(poll_interval);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakeCtrl {
        states: RefCell<Vec<String>>,
    }
    impl ServiceController for FakeCtrl {
        fn query_state(&self, _name: &str) -> Result<String, String> {
            let mut s = self.states.borrow_mut();
            if s.len() > 1 {
                Ok(s.remove(0))
            } else {
                Ok(s[0].clone())
            }
        }
        fn stop_service(&self, _name: &str) -> Result<(), String> {
            Ok(())
        }
        fn start_service(&self, _name: &str) -> Result<(), String> {
            Ok(())
        }
    }

    #[test]
    fn waits_for_stopped_then_running_and_blocks_duplicate_command() {
        let dir = std::env::temp_dir().join(format!("argus_exec_test_{}", std::process::id()));
        let store = AgentStore::open(&dir.join("q.db"), 10).unwrap();
        let mut approved = BTreeSet::new();
        approved.insert("Spooler".into());
        let cmd = RemoteCommand {
            command_id: "cmd-99".into(),
            incident_id: "inc-1".into(),
            agent_id: "agent-1".into(),
            action: "restart_service".into(),
            target: "Spooler".into(),
            status: "approved".into(),
            approved_by_uid: "mgr-1".into(),
            expires_at: "2099-01-01T00:00:00Z".into(),
        };
        let ctrl = FakeCtrl {
            states: RefCell::new(vec![
                "STOP_PENDING".into(),
                "STOPPED".into(),
                "RUNNING".into(),
            ]),
        };
        execute_restart_command(
            &store,
            &ctrl,
            &cmd,
            "agent-1",
            &approved,
            "2026-12-25T00:00:00Z",
            Duration::from_millis(1),
            Duration::from_secs(1),
        )
        .unwrap();

        let dup = execute_restart_command(
            &store,
            &ctrl,
            &cmd,
            "agent-1",
            &approved,
            "2026-12-25T00:00:00Z",
            Duration::from_millis(1),
            Duration::from_secs(1),
        );
        assert!(matches!(dup, Err(ExecError::Duplicate(_))));
        let _ = std::fs::remove_dir_all(dir);
    }
}
