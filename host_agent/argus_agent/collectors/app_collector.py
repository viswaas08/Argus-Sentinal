from __future__ import annotations

import time
from typing import Any, Dict, List
import requests

from argus_agent.core.config import HttpEndpointConfig


def check_http_endpoints(endpoints: List[HttpEndpointConfig]) -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []
    for ep in endpoints:
        start = time.perf_counter()
        try:
            resp = requests.get(ep.url, timeout=ep.timeout_seconds)
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            available = resp.status_code == ep.expected_status
            results.append(
                {
                    "id": ep.id,
                    "name": ep.name,
                    "url": ep.url,
                    "statusCode": resp.status_code,
                    "expectedStatus": ep.expected_status,
                    "latencyMs": latency_ms,
                    "available": available,
                    "errorClass": None if available else "unexpected_status",
                }
            )
        except requests.Timeout:
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            results.append(
                {
                    "id": ep.id,
                    "name": ep.name,
                    "url": ep.url,
                    "statusCode": None,
                    "expectedStatus": ep.expected_status,
                    "latencyMs": latency_ms,
                    "available": False,
                    "errorClass": "timeout",
                }
            )
        except requests.RequestException as exc:
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            results.append(
                {
                    "id": ep.id,
                    "name": ep.name,
                    "url": ep.url,
                    "statusCode": None,
                    "expectedStatus": ep.expected_status,
                    "latencyMs": latency_ms,
                    "available": False,
                    "errorClass": type(exc).__name__,
                }
            )
    return results
