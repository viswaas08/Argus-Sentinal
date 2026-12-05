from __future__ import annotations

import platform
from pathlib import Path
from typing import Any, Dict, List

from argus_agent.connectors.base import Connector


class DockerConnector(Connector):
    name = "docker"
    supported_platforms = ["windows", "linux"]
    capabilities = ["container_discovery", "state_health", "cpu_mem_io", "restart_count"]

    @staticmethod
    def _is_forbidden_endpoint(endpoint: str) -> bool:
        return ":2375" in endpoint or endpoint.startswith("tcp://")

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        if platform.system() == "Windows":
            return [{"endpoint": "//./pipe/docker_engine", "transport": "named_pipe"}]
        sock = Path("/var/run/docker.sock")
        if sock.exists():
            return [{"endpoint": str(sock), "transport": "unix_socket"}]
        return []

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        endpoint = str(config.get("endpoint", ""))
        if self._is_forbidden_endpoint(endpoint):
            return {
                "valid": False,
                "reason": "Unauthenticated Docker TCP port 2375 is prohibited; use local pipe or socket.",
            }
        return {"valid": True, "endpoint": endpoint}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        if not val["valid"]:
            return {"ok": False, "error": val["reason"]}
        return {"ok": True, "scope": "container_level", "endpoint": val["endpoint"]}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "scope": "container_level",
            "containers": config.get("mockContainers", []),
            "note": "Container metrics are isolated from host-level OS/systemd metrics.",
        }

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)
