from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Literal, Optional
from pydantic import BaseModel, Field

WorkerType = Literal["prediction", "detection", "recovery", "verification"]
TaskStatus = Literal["pending", "leased", "completed", "failed", "dead_letter", "expired"]


class WorkerTask(BaseModel):
    task_id: str
    idempotency_key: str
    org_id: str
    worker_type: WorkerType
    payload: Dict[str, Any]
    status: TaskStatus = "pending"
    attempts: int = 0
    max_attempts: int = 3
    lease_owner: Optional[str] = None
    lease_expires_at: Optional[datetime] = None
    expires_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc) + timedelta(minutes=15)
    )
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class WorkerResult(BaseModel):
    task_id: str
    worker_type: WorkerType
    org_id: str
    success: bool
    output: Dict[str, Any] = Field(default_factory=dict)
    error: Optional[str] = None
    duration_ms: float = 0.0
    completed_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class WorkerHeartbeat(BaseModel):
    worker_type: WorkerType
    runtime_instance: str
    version: str
    status: Literal["running", "degraded", "stopped"] = "running"
    last_heartbeat: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_execution: Optional[datetime] = None
    pending_tasks: int = 0
    completed_tasks: int = 0
    failed_tasks: int = 0
    avg_execution_ms: float = 0.0
    recent_error: Optional[str] = None
