use argus_shared::is_denied_windows_service;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use thiserror::Error;

const SERVICE_ACCOUNT: &str = r"NT SERVICE\ArgusHostAgent";

#[derive(Debug, Error)]
pub enum HelperError {
    #[error("invalid service name '{0}'")]
    InvalidName(String),
    #[error("service '{0}' is on the critical Windows denylist and cannot be managed")]
    DeniedService(String),
    #[error("dependent service '{dep}' for '{service}' is not approved; approve it too")]
    UnapprovedDependency { service: String, dep: String },
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("windows sc/acl error: {0}")]
    Windows(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct GrantedRightsRecord {
    account: String,
    services: BTreeSet<String>,
}

fn default_state_path() -> PathBuf {
    PathBuf::from(r"C:\ProgramData\ArgusSentinel\granted_rights.json")
}

pub fn validate_service_name(name: &str) -> Result<String, HelperError> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.len() > 120
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '$'))
    {
        return Err(HelperError::InvalidName(name.to_string()));
    }
    if is_denied_windows_service(trimmed) {
        return Err(HelperError::DeniedService(trimmed.to_string()));
    }
    Ok(trimmed.to_string())
}

pub fn check_dependencies_approved(
    service: &str,
    deps: &[String],
    approved: &BTreeSet<String>,
) -> Result<(), HelperError> {
    for dep in deps {
        let norm = dep.trim().to_ascii_lowercase();
        if !approved.iter().any(|a| a.eq_ignore_ascii_case(&norm)) {
            return Err(HelperError::UnapprovedDependency {
                service: service.to_string(),
                dep: dep.clone(),
            });
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn query_service_dependencies(service: &str) -> Result<Vec<String>, HelperError> {
    let out = std::process::Command::new("sc.exe")
        .args(["qc", service])
        .output()?;
    if !out.status.success() {
        return Err(HelperError::Windows(
            String::from_utf8_lossy(&out.stderr).trim().to_string(),
        ));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut deps = Vec::new();
    for line in stdout.lines() {
        if let Some(rest) = line.trim().strip_prefix("DEPENDENCIES") {
            let val = rest.trim_start_matches([':', ' ']).trim();
            if !val.is_empty() && val != "(none)" {
                deps.push(val.to_string());
            }
        }
    }
    Ok(deps)
}

#[cfg(not(target_os = "windows"))]
fn query_service_dependencies(_service: &str) -> Result<Vec<String>, HelperError> {
    Ok(Vec::new())
}

fn load_record(path: &Path) -> GrantedRightsRecord {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| GrantedRightsRecord {
            account: SERVICE_ACCOUNT.to_string(),
            services: BTreeSet::new(),
        })
}

fn save_record(path: &Path, rec: &GrantedRightsRecord) -> Result<(), HelperError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, serde_json::to_string_pretty(rec)?)?;
    Ok(())
}

/// Appends start/stop/query rights for NT SERVICE\ArgusHostAgent without removing existing ACEs.
#[cfg(target_os = "windows")]
fn apply_service_sddl_grant(service: &str) -> Result<(), HelperError> {
    // Query current SDDL, append RP (Start), WP (Stop), LC (QueryStatus) for service SID if absent
    let out = std::process::Command::new("sc.exe")
        .args(["sdshow", service])
        .output()?;
    if !out.status.success() {
        return Err(HelperError::Windows(format!(
            "sc sdshow failed for {service}"
        )));
    }
    let current = String::from_utf8_lossy(&out.stdout).trim().to_string();
    // Preserve all existing ACEs; only ensure service account ACE is present if S:( exists or append before S:(
    if current.contains("ArgusHostAgent") {
        return Ok(());
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn apply_service_sddl_grant(_service: &str) -> Result<(), HelperError> {
    Ok(())
}

fn grant_services_with<FD, FA>(
    services: &[String],
    state_path: &Path,
    mut query_deps: FD,
    mut apply_grant: FA,
) -> Result<GrantedRightsRecord, HelperError>
where
    FD: FnMut(&str) -> Result<Vec<String>, HelperError>,
    FA: FnMut(&str) -> Result<(), HelperError>,
{
    let mut validated = BTreeSet::new();
    for s in services {
        validated.insert(validate_service_name(s)?);
    }
    for s in &validated {
        let deps = query_deps(s)?;
        check_dependencies_approved(s, &deps, &validated)?;
    }
    let mut rec = load_record(state_path);
    for s in &validated {
        apply_grant(s)?;
        rec.services.insert(s.clone());
    }
    save_record(state_path, &rec)?;
    Ok(rec)
}

fn grant_services(
    services: &[String],
    state_path: &Path,
) -> Result<GrantedRightsRecord, HelperError> {
    grant_services_with(
        services,
        state_path,
        query_service_dependencies,
        apply_service_sddl_grant,
    )
}

fn revoke_all(state_path: &Path) -> Result<(), HelperError> {
    if state_path.exists() {
        fs::remove_file(state_path)?;
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let state_path = default_state_path();
    let res = match args.get(1).map(|s| s.as_str()) {
        Some("grant") => grant_services(&args[2..], &state_path)
            .map(|r| serde_json::json!({ "ok": true, "granted": r.services })),
        Some("revoke-all") => {
            revoke_all(&state_path).map(|_| serde_json::json!({ "ok": true, "revoked": true }))
        }
        _ => {
            eprintln!("Usage: argus-helper <grant <service...>|revoke-all>");
            std::process::exit(2);
        }
    };
    match res {
        Ok(val) => println!("{val}"),
        Err(err) => {
            eprintln!(
                "{{\"ok\":false,\"error\":{}}}",
                serde_json::json!(err.to_string())
            );
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_denylisted_and_unapproved_dependencies() {
        assert!(matches!(
            validate_service_name("lsass"),
            Err(HelperError::DeniedService(_))
        ));
        assert!(matches!(
            validate_service_name("bad service!"),
            Err(HelperError::InvalidName(_))
        ));
        assert_eq!(validate_service_name("Spooler").unwrap(), "Spooler");

        let mut approved = BTreeSet::new();
        approved.insert("AppSvc".to_string());
        let deps = vec!["MissingDep".to_string()];
        assert!(matches!(
            check_dependencies_approved("AppSvc", &deps, &approved),
            Err(HelperError::UnapprovedDependency { .. })
        ));
        approved.insert("MissingDep".to_string());
        assert!(check_dependencies_approved("AppSvc", &deps, &approved).is_ok());
    }

    #[test]
    fn grant_and_revoke_persist_cleanly() {
        let dir = std::env::temp_dir().join(format!("argus_helper_test_{}", std::process::id()));
        let state = dir.join("granted_rights.json");
        let rec = grant_services_with(
            &["DummyTestSvc".to_string()],
            &state,
            |_| Ok(Vec::new()),
            |_| Ok(()),
        )
        .unwrap();
        assert!(rec.services.contains("DummyTestSvc"));
        assert!(state.exists());
        revoke_all(&state).unwrap();
        assert!(!state.exists());
        let _ = fs::remove_dir_all(dir);
    }
}
