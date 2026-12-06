from __future__ import annotations

import socket
import time
from typing import Any, Dict, List

from argus_agent.core.config import DatabaseMonitorConfig


def check_databases(monitors: List[DatabaseMonitorConfig]) -> List[Dict[str, Any]]:
    """Optional read-only database connectivity/health probe. Never logs or stores DB passwords."""
    results: List[Dict[str, Any]] = []
    for mon in monitors:
        start = time.perf_counter()
        try:
            with socket.create_connection((mon.host, mon.port), timeout=mon.timeout_seconds):
                latency_ms = round((time.perf_counter() - start) * 1000, 2)
                results.append(
                    {
                        "id": mon.id,
                        "name": mon.name,
                        "engine": mon.engine,
                        "host": mon.host,
                        "port": mon.port,
                        "available": True,
                        "latencyMs": latency_ms,
                        "errorClass": None,
                    }
                )
        except OSError as exc:
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            results.append(
                {
                    "id": mon.id,
                    "name": mon.name,
                    "engine": mon.engine,
                    "host": mon.host,
                    "port": mon.port,
                    "available": False,
                    "latencyMs": latency_ms,
                    "errorClass": type(exc).__name__,
                }
            )
    return results
