from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Optional


class TelemetryValidationError(ValueError):
    """Raised when incoming Host Agent metric payload fails schema or tenant checks."""


def parse_iso_timestamp(raw: Any) -> datetime:
    if not raw or not isinstance(raw, str):
        raise TelemetryValidationError("Missing or non-string telemetry timestamp")
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError as exc:
        raise TelemetryValidationError(f"Invalid ISO-8601 timestamp '{raw}': {exc}") from exc


def normalize_metric_payload(
    path_org_id: str,
    metric_id: str,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    if not isinstance(payload, dict):
        raise TelemetryValidationError("Metric payload must be an object")

    doc_org = str(payload.get("orgId", ""))
    agent_id = str(payload.get("agentId", ""))
    if not doc_org or doc_org != path_org_id:
        raise TelemetryValidationError(f"Cross-tenant mismatch: path org '{path_org_id}' != doc org '{doc_org}'")
    if not agent_id:
        raise TelemetryValidationError("Metric payload missing agentId")

    ts = parse_iso_timestamp(payload.get("timestamp"))
    ts_iso = ts.isoformat()

    normalized: Dict[str, Any] = {
        "metricId": metric_id,
        "orgId": doc_org,
        "agentId": agent_id,
        "timestamp": ts_iso,
        "os": str(payload.get("os", "")),
        "agentVersion": str(payload.get("agentVersion", "")),
        "categories": {},
    }

    # Category 1: CPU / Memory / Network (from SystemCollector.collect_cpu_memory)
    if "cpuPercent" in payload or isinstance(payload.get("cpu"), dict):
        cpu_val = payload["cpuPercent"] if "cpuPercent" in payload else payload["cpu"].get("totalPercent")
        if cpu_val is not None:
            normalized["categories"]["cpu"] = {"timestamp": ts_iso, "data": {"totalPercent": float(cpu_val)}}

    if "memoryPercent" in payload or isinstance(payload.get("memory"), dict):
        mem_val = payload["memoryPercent"] if "memoryPercent" in payload else payload["memory"].get("percent")
        if mem_val is not None:
            normalized["categories"]["memory"] = {"timestamp": ts_iso, "data": {"percent": float(mem_val)}}

    if isinstance(payload.get("network"), dict):
        normalized["categories"]["network"] = {"timestamp": ts_iso, "data": payload["network"]}

    # Category 2: Disks / Services / Applications / Databases
    if isinstance(payload.get("disks"), list):
        normalized["categories"]["disks"] = {"timestamp": ts_iso, "data": payload["disks"][:32]}
    if isinstance(payload.get("services"), list):
        normalized["categories"]["services"] = {"timestamp": ts_iso, "data": payload["services"][:100]}
    if isinstance(payload.get("applications"), list):
        normalized["categories"]["applications"] = {"timestamp": ts_iso, "data": payload["applications"][:50]}
    if isinstance(payload.get("databases"), list):
        normalized["categories"]["databases"] = {"timestamp": ts_iso, "data": payload["databases"][:50]}

    if not normalized["categories"]:
        raise TelemetryValidationError("Metric payload contained no recognized telemetry categories")

    return normalized
