from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any, Dict, List
import numpy as np
from sklearn.ensemble import IsolationForest


class DetectionAgent:
    """Identifies anomalies using static thresholds and Isolation Forest with deterministic deduplication."""

    @staticmethod
    def deduplication_key(org_id: str, host_id: str, anomaly_type: str, target: str) -> str:
        raw = f"{org_id}:{host_id}:{anomaly_type}:{target}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]

    def detect(
        self,
        org_id: str,
        host_id: str,
        telemetry: Dict[str, Any],
        history_vectors: List[List[float]] | None = None,
    ) -> List[Dict[str, Any]]:
        anomalies: List[Dict[str, Any]] = []
        now_iso = datetime.now(timezone.utc).isoformat()

        cpu = float(telemetry.get("cpu", {}).get("totalPercent", 0.0))
        mem = float(telemetry.get("memory", {}).get("percent", 0.0))

        if cpu >= 92.0:
            anomalies.append(
                self._make_anomaly(
                    org_id, host_id, "cpu_spike", host_id, "critical",
                    {"cpuPercent": cpu}, 0.95, now_iso
                )
            )
        if mem >= 90.0:
            anomalies.append(
                self._make_anomaly(
                    org_id, host_id, "memory_pressure", host_id, "high",
                    {"memoryPercent": mem}, 0.92, now_iso
                )
            )

        for disk in telemetry.get("disks", []):
            if float(disk.get("percent", 0.0)) >= 92.0:
                anomalies.append(
                    self._make_anomaly(
                        org_id, host_id, "disk_exhaustion", str(disk.get("mountpoint", "/")),
                        "high", {"disk": disk}, 0.94, now_iso
                    )
                )

        for svc in telemetry.get("services", []):
            if str(svc.get("state", "")).lower() in {"stopped", "failed", "inactive"}:
                anomalies.append(
                    self._make_anomaly(
                        org_id, host_id, "service_failure", str(svc.get("name", "unknown")),
                        "critical", {"service": svc}, 0.98, now_iso
                    )
                )

        for app in telemetry.get("applications", []):
            if not app.get("available", True):
                anomalies.append(
                    self._make_anomaly(
                        org_id, host_id, "application_downtime", str(app.get("name", app.get("url", ""))),
                        "critical", {"application": app}, 0.96, now_iso
                    )
                )

        # Multivariate Isolation Forest check when baseline history is available
        if history_vectors and len(history_vectors) >= 10:
            clf = IsolationForest(contamination=0.05, random_state=42)
            clf.fit(np.array(history_vectors, dtype=float))
            pred = clf.predict(np.array([[cpu, mem]], dtype=float))[0]
            if pred == -1 and not anomalies:
                anomalies.append(
                    self._make_anomaly(
                        org_id, host_id, "correlated_anomaly", host_id, "medium",
                        {"cpuPercent": cpu, "memoryPercent": mem, "detector": "IsolationForest"},
                        0.78, now_iso
                    )
                )

        return anomalies

    def _make_anomaly(
        self,
        org_id: str,
        host_id: str,
        anomaly_type: str,
        target: str,
        severity: str,
        evidence: Dict[str, Any],
        confidence: float,
        timestamp: str,
    ) -> Dict[str, Any]:
        dedup_id = self.deduplication_key(org_id, host_id, anomaly_type, target)
        return {
            "incidentKey": dedup_id,
            "orgId": org_id,
            "hostId": host_id,
            "anomalyType": anomaly_type,
            "target": target,
            "severity": severity,
            "evidence": evidence,
            "confidence": confidence,
            "timestamp": timestamp,
            "investigationRequested": True,
        }
