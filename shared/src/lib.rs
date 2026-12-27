use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const PIPE_NAME: &str = r"\\.\pipe\argus-sentinel-agent";
pub const UNIX_SOCKET_PATH: &str = "/run/argus-agent/argus.sock";
pub const PROTOCOL_VERSION: &str = "1.0";
pub const MAX_FRAME_BYTES: usize = 64 * 1024;

pub const CRITICAL_WINDOWS_SERVICE_DENYLIST: &[&str] = &[
    "wininit",
    "csrss",
    "lsass",
    "services",
    "smss",
    "svchost",
    "rpcSs",
    "rpcss",
    "dcomlaunch",
    "plugplay",
    "samss",
    "eventlog",
    "bfe",
    "mpssvc",
    "argushostagent",
];

pub fn is_denied_windows_service(name: &str) -> bool {
    let norm = name.trim().to_ascii_lowercase();
    CRITICAL_WINDOWS_SERVICE_DENYLIST
        .iter()
        .any(|d| d.eq_ignore_ascii_case(&norm))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PipeOperation {
    GetServiceStatus,
    GetMachineInformation,
    GetRegistrationStatus,
    DiscoverServices,
    ClaimEnrollment,
    SetWatchedServices,
    RunChecks,
    GetDiagnostics,
    GetAgentDiagnostics,
    GetLiveTelemetry,
    CheckUpdates,
    RequestSafeServiceRestart,
    DisconnectIntegration,
    Unenroll,
    #[serde(other)]
    Unknown,
}

impl PipeOperation {
    pub fn requires_elevation(self) -> bool {
        matches!(
            self,
            Self::ClaimEnrollment | Self::SetWatchedServices | Self::Unenroll
        )
    }
}

fn deserialize_protocol_version<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v = serde_json::Value::deserialize(deserializer)?;
    match v {
        serde_json::Value::String(s) => Ok(s),
        serde_json::Value::Number(n) => {
            if n.as_u64() == Some(1) {
                Ok("1.0".to_string())
            } else {
                Ok(n.to_string())
            }
        }
        _ => Err(serde::de::Error::custom(
            "expected string or number protocolVersion",
        )),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipeRequest {
    #[serde(deserialize_with = "deserialize_protocol_version")]
    pub protocol_version: String,
    pub request_id: String,
    pub correlation_id: String,
    pub operation: PipeOperation,
    #[serde(alias = "auth_token")]
    pub auth_token: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipeError {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipeResponse {
    pub protocol_version: String,
    pub request_id: String,
    pub correlation_id: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<PipeError>,
}

#[derive(Debug, Error)]
pub enum FrameError {
    #[error("frame exceeds 64 KB limit ({0} bytes)")]
    TooLarge(usize),
    #[error("truncated frame header or payload")]
    Truncated,
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

pub fn encode_frame<T: Serialize>(msg: &T) -> Result<Vec<u8>, FrameError> {
    let payload = serde_json::to_vec(msg)?;
    if payload.len() > MAX_FRAME_BYTES {
        return Err(FrameError::TooLarge(payload.len()));
    }
    let len = payload.len() as u32;
    let mut out = Vec::with_capacity(4 + payload.len());
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&payload);
    Ok(out)
}

pub fn decode_frame<T: for<'de> Deserialize<'de>>(bytes: &[u8]) -> Result<T, FrameError> {
    if bytes.len() < 4 {
        return Err(FrameError::Truncated);
    }
    let len = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    if len > MAX_FRAME_BYTES {
        return Err(FrameError::TooLarge(len));
    }
    if bytes.len() < 4 + len {
        return Err(FrameError::Truncated);
    }
    Ok(serde_json::from_slice(&bytes[4..4 + len])?)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskReading {
    pub mount: String,
    pub used_percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceReading {
    pub name: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryReading {
    pub id: String,
    pub at: String,
    pub cpu: f64,
    pub memory: f64,
    pub disks: Vec<DiskReading>,
    pub services: Vec<ServiceReading>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCommand {
    pub command_id: String,
    pub incident_id: String,
    pub agent_id: String,
    pub action: String,
    pub target: String,
    pub status: String,
    pub approved_by_uid: String,
    pub expires_at: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_roundtrip_and_size_limit() {
        let req = PipeRequest {
            protocol_version: PROTOCOL_VERSION.to_string(),
            request_id: "r1".into(),
            correlation_id: "c1".into(),
            operation: PipeOperation::GetServiceStatus,
            auth_token: "tok".into(),
            params: serde_json::json!({}),
        };
        let encoded = encode_frame(&req).expect("encode");
        let decoded: PipeRequest = decode_frame(&encoded).expect("decode");
        assert_eq!(decoded.request_id, "r1");
        assert_eq!(decoded.operation, PipeOperation::GetServiceStatus);

        let oversized = vec![0u8; MAX_FRAME_BYTES + 1];
        let huge = serde_json::json!({ "blob": String::from_utf8_lossy(&oversized) });
        assert!(matches!(encode_frame(&huge), Err(FrameError::TooLarge(_))));
    }

    #[test]
    fn denylist_blocks_critical_services_and_elevation_rules_match() {
        assert!(is_denied_windows_service("lsass"));
        assert!(is_denied_windows_service("ArgusHostAgent"));
        assert!(!is_denied_windows_service("Spooler"));
        assert!(PipeOperation::ClaimEnrollment.requires_elevation());
        assert!(PipeOperation::SetWatchedServices.requires_elevation());
        assert!(PipeOperation::Unenroll.requires_elevation());
        assert!(!PipeOperation::GetServiceStatus.requires_elevation());
    }
}
