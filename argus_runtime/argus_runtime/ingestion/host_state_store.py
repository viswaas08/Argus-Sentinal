from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any, Dict, Optional

DEFAULT_STALENESS_WINDOWS_S: Dict[str, int] = {
    "cpu": 180,
    "memory": 180,
    "network": 180,
    "disks": 300,
    "services": 300,
    "applications": 300,
    "databases": 300,
}


class HostStateStore:
    """Bounded per-host telemetry state store handling out-of-order events and staleness."""

    def __init__(self, staleness_windows_s: Optional[Dict[str, int]] = None) -> None:
        self._lock = threading.Lock()
        self._hosts: Dict[str, Dict[str, Any]] = {}
        self._windows = staleness_windows_s or DEFAULT_STALENESS_WINDOWS_S

    def merge(self, normalized: Dict[str, Any], now: Optional[datetime] = None) -> Dict[str, Any]:
        key = f"{normalized['orgId']}:{normalized['agentId']}"
        ref_now = now or datetime.now(timezone.utc)
        with self._lock:
            state = self._hosts.setdefault(
                key,
                {
                    "orgId": normalized["orgId"],
                    "agentId": normalized["agentId"],
                    "os": normalized.get("os", ""),
                    "categories": {},
                },
            )
            if normalized.get("os"):
                state["os"] = normalized["os"]

            cats: Dict[str, Dict[str, Any]] = state["categories"]
            for cat_name, cat_entry in normalized.get("categories", {}).items():
                incoming_ts = datetime.fromisoformat(str(cat_entry["timestamp"]).replace("Z", "+00:00"))
                existing = cats.get(cat_name)
                if existing:
                    existing_ts = datetime.fromisoformat(str(existing["timestamp"]).replace("Z", "+00:00"))
                    if incoming_ts < existing_ts:
                        # Out-of-order older event: do not overwrite newer state
                        continue
                cats[cat_name] = cat_entry

            # Build coherent bounded snapshot excluding stale or absent categories (never fabricate 0)
            snapshot: Dict[str, Any] = {
                "categoryTimestamps": {},
                "staleCategories": [],
            }
            for cat_name, entry in cats.items():
                entry_ts = datetime.fromisoformat(str(entry["timestamp"]).replace("Z", "+00:00"))
                age_s = (ref_now - entry_ts).total_seconds()
                max_age = self._windows.get(cat_name, 300)
                if age_s > max_age:
                    snapshot["staleCategories"].append(cat_name)
                    continue
                snapshot["categoryTimestamps"][cat_name] = entry["timestamp"]
                snapshot[cat_name] = entry["data"]
            return snapshot
