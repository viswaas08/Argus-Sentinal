use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LogConfig {
    pub enabled: bool,
    pub level: String,
    pub log_dir: String,
}

impl Default for LogConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            level: "INFO".to_string(),
            log_dir: default_log_dir().to_string_lossy().to_string(),
        }
    }
}

pub fn default_log_dir() -> PathBuf {
    if let Ok(override_dir) = std::env::var("ARGUS_LOG_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(data_dir) = std::env::var("ARGUS_DATA_DIR") {
        let trimmed = data_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join("logs");
        }
    }
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".to_string());
        PathBuf::from(base).join("ArgusSentinel").join("logs")
    }
    #[cfg(not(target_os = "windows"))]
    {
        PathBuf::from("/var/lib/argus-agent/logs")
    }
}

pub fn ensure_log_dir_initialized() -> Result<PathBuf, String> {
    let dir = default_log_dir();
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() {
            return Err(format!(
                "Refusing symlinked log directory: {}",
                dir.display()
            ));
        }
    }
    fs::create_dir_all(&dir).map_err(|e| {
        format!(
            "Failed to create log directory '{}' (os_error={:?}): {}",
            dir.display(),
            e.raw_os_error(),
            e
        )
    })?;
    Ok(dir)
}

fn config_path() -> PathBuf {
    default_log_dir().join("log_config.json")
}

pub fn load_log_config() -> LogConfig {
    let p = config_path();
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(mut cfg) = serde_json::from_str::<LogConfig>(&raw) {
            cfg.log_dir = default_log_dir().to_string_lossy().to_string();
            return cfg;
        }
    }
    LogConfig::default()
}

pub fn save_log_config(enabled: bool, level: &str) -> Result<LogConfig, String> {
    let normalized = match level.to_uppercase().as_str() {
        "DEBUG" | "INFO" | "WARNING" | "ERROR" => level.to_uppercase(),
        _ => return Err(format!("Unsupported log level: {}", level)),
    };
    let cfg = LogConfig {
        enabled,
        level: normalized,
        log_dir: default_log_dir().to_string_lossy().to_string(),
    };
    let dir = default_log_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create log directory: {}", e))?;
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(config_path(), json).map_err(|e| format!("Failed to save log config: {}", e))?;
    Ok(cfg)
}

fn level_rank(level: &str) -> u8 {
    match level.to_uppercase().as_str() {
        "DEBUG" => 10,
        "INFO" => 20,
        "WARNING" => 30,
        "ERROR" => 40,
        _ => 20,
    }
}

pub fn iso_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    format!("{}Z", secs)
}

pub fn redact_text(input: &str) -> String {
    let mut out = input.to_string();
    for key in [
        "SNT1.",
        "Bearer ",
        "auth_token",
        "refreshToken",
        "idToken",
        "password",
        "apiKey",
    ] {
        if out.contains(key) {
            out = out.replace(key, "[REDACTED_KEY]");
        }
    }
    out
}

pub fn write_event(
    stream: &str,
    level: &str,
    component: &str,
    action: &str,
    correlation_id: &str,
    status: &str,
    message: &str,
    error_code: Option<&str>,
) {
    let cfg = load_log_config();
    if !cfg.enabled || level_rank(level) < level_rank(&cfg.level) {
        return;
    }
    let dir = match ensure_log_dir_initialized() {
        Ok(d) => d,
        Err(err) => {
            eprintln!(
                "[argus-log-fallback] corr={} {}",
                correlation_id,
                redact_text(&err)
            );
            return;
        }
    };
    let filename = match stream {
        "connection-center" => "connection-center.log",
        "installer" => "installer.log",
        "host-agent" => "host-agent.log",
        "ipc" => "ipc.log",
        "recovery" => "recovery.log",
        "errors" => "errors.log",
        _ => "connection-center.log",
    };
    let mut entry = serde_json::json!({
        "timestamp": iso_now(),
        "level": level.to_uppercase(),
        "component": component,
        "action": action,
        "correlationId": correlation_id,
        "status": status,
        "message": redact_text(message),
    });
    if let Some(code) = error_code {
        entry["errorCode"] = serde_json::Value::String(code.to_string());
    }
    let target_path = dir.join(filename);
    if fs::symlink_metadata(&target_path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        eprintln!(
            "[argus-log-fallback] corr={} Refusing symlinked log file {}",
            correlation_id,
            target_path.display()
        );
        return;
    }
    let line = format!("{}\n", entry);
    match OpenOptions::new()
        .create(true)
        .append(true)
        .open(&target_path)
    {
        Ok(mut f) => {
            if let Err(e) = f.write_all(line.as_bytes()) {
                eprintln!(
                    "[argus-log-fallback] corr={} op=write path={} os_error={:?} err={}",
                    correlation_id,
                    target_path.display(),
                    e.raw_os_error(),
                    e
                );
            }
        }
        Err(e) => {
            eprintln!(
                "[argus-log-fallback] corr={} op=open path={} os_error={:?} err={}",
                correlation_id,
                target_path.display(),
                e.raw_os_error(),
                e
            );
        }
    }
    if level.eq_ignore_ascii_case("ERROR") && filename != "errors.log" {
        let err_path = dir.join("errors.log");
        if let Ok(mut ef) = OpenOptions::new().create(true).append(true).open(&err_path) {
            let _ = ef.write_all(line.as_bytes());
        }
    }
}

pub fn read_allowlisted_logs(
    stream: &str,
    min_level: Option<&str>,
    search: Option<&str>,
    limit: usize,
) -> Result<Vec<serde_json::Value>, String> {
    let dir = default_log_dir();
    let files: Vec<&str> = match stream {
        "all" => vec![
            "connection-center.log",
            "installer.log",
            "host-agent.log",
            "ipc.log",
            "recovery.log",
            "errors.log",
        ],
        "connection-center" => vec!["connection-center.log"],
        "installer" => vec!["installer.log"],
        "host-agent" => vec!["host-agent.log"],
        "ipc" => vec!["ipc.log"],
        "recovery" => vec!["recovery.log"],
        "errors" => vec!["errors.log"],
        _ => return Err(format!("Invalid log stream '{}'", stream)),
    };

    let min_rank = min_level.map(level_rank).unwrap_or(0);
    let q = search.unwrap_or("").to_lowercase();
    let mut entries = Vec::new();

    for fname in files {
        let path = dir.join(fname);
        if let Ok(content) = fs::read_to_string(&path) {
            for line in content.lines() {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(line) {
                    let lvl = val.get("level").and_then(|v| v.as_str()).unwrap_or("INFO");
                    if level_rank(lvl) < min_rank {
                        continue;
                    }
                    if !q.is_empty() && !line.to_lowercase().contains(&q) {
                        continue;
                    }
                    entries.push(val);
                }
            }
        }
    }

    if entries.len() > limit {
        entries = entries.split_off(entries.len() - limit);
    }
    Ok(entries)
}

pub fn export_redacted_bundle() -> Result<String, String> {
    let dir = default_log_dir();
    let export_dir = dir.join("exports");
    fs::create_dir_all(&export_dir).map_err(|e| e.to_string())?;
    let out_path = export_dir.join(format!(
        "argus-diagnostics-{}.log",
        iso_now().replace(':', "-")
    ));
    let mut combined = String::new();
    for fname in [
        "connection-center.log",
        "installer.log",
        "host-agent.log",
        "ipc.log",
        "recovery.log",
        "errors.log",
    ] {
        let p = dir.join(fname);
        if let Ok(content) = fs::read_to_string(&p) {
            combined.push_str(&format!("=== {} ===\n{}\n", fname, redact_text(&content)));
        }
    }
    fs::write(&out_path, combined).map_err(|e| e.to_string())?;
    Ok(out_path.to_string_lossy().to_string())
}

pub fn clear_all_logs() -> Result<(), String> {
    let dir = default_log_dir();
    if !dir.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        if let Ok(e) = entry {
            let p = e.path();
            if p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("log") {
                let _ = fs::remove_file(p);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ensure_log_dir_creates_missing_directory() {
        let tmp = std::env::temp_dir().join(format!("argus-log-test-{}", iso_now()));
        let nested = tmp.join("sub").join("logs");
        std::env::set_var("ARGUS_LOG_DIR", &nested);
        let created = ensure_log_dir_initialized().unwrap();
        assert_eq!(created, nested);
        assert!(nested.is_dir());
        std::env::remove_var("ARGUS_LOG_DIR");
        let _ = fs::remove_dir_all(&tmp);
    }
}
