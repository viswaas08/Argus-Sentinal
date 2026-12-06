from __future__ import annotations

import json
import os
import platform
from pathlib import Path
from typing import Any, Dict, List
from pydantic import BaseModel, Field


def default_data_dir() -> Path:
    override = os.environ.get("ARGUS_DATA_DIR")
    if override:
        return Path(override)
    if platform.system() == "Windows":
        base = Path(os.environ.get("ProgramData", r"C:\ProgramData"))
        return base / "ArgusSentinel"
    return Path("/var/lib/argus-agent")


class HttpEndpointConfig(BaseModel):
    id: str
    name: str
    url: str
    expected_status: int = 200
    timeout_seconds: float = 5.0


class DatabaseMonitorConfig(BaseModel):
    id: str
    name: str
    engine: str  # postgres | mysql | mssql
    host: str
    port: int
    timeout_seconds: float = 3.0


class AgentConfig(BaseModel):
    agent_id: str = ""
    org_id: str = ""
    firebase_api_key: str = ""
    firebase_project_id: str = ""
    data_dir: Path = Field(default_factory=default_data_dir)
    cpu_mem_interval_s: int = 15
    network_interval_s: int = 15
    disk_interval_s: int = 60
    process_interval_s: int = 60
    service_interval_s: int = 45
    app_interval_s: int = 30
    heartbeat_interval_s: int = 30
    command_poll_interval_s: int = 8
    offline_queue_max_rows: int = 5000
    allowed_services: List[str] = Field(default_factory=list)
    http_endpoints: List[HttpEndpointConfig] = Field(default_factory=list)
    database_monitors: List[DatabaseMonitorConfig] = Field(default_factory=list)
    monitoring_profile: str = "standard"


def load_agent_config(data_dir: Path | None = None) -> AgentConfig:
    d = data_dir or default_data_dir()
    cfg_path = d / "agent.json"
    if cfg_path.is_file() and not cfg_path.is_symlink():
        raw = json.loads(cfg_path.read_text(encoding="utf-8"))
        raw["data_dir"] = str(d)
        return AgentConfig.model_validate(raw)
    return AgentConfig(data_dir=d)


def save_agent_config(cfg: AgentConfig) -> Path:
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    cfg_path = cfg.data_dir / "agent.json"
    payload = cfg.model_dump(mode="json")
    cfg_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return cfg_path


def is_enrolled_config_valid(cfg: AgentConfig, creds: Dict[str, Any] | None) -> bool:
    if not creds:
        return False
    return bool(
        cfg.firebase_project_id
        and cfg.agent_id
        and cfg.org_id
        and (creds.get("idToken") or creds.get("refreshToken"))
    )
