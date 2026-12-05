from __future__ import annotations

from pathlib import Path
from typing import List, Optional
from pydantic import BaseModel, Field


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
    data_dir: Path = Field(default_factory=lambda: Path.home() / ".argus-agent")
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
