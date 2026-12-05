from __future__ import annotations

import json
import os
import platform
import socket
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

    @staticmethod
    def _default_endpoint() -> str:
        return r"\\.\pipe\docker_engine" if platform.system() == "Windows" else "/var/run/docker.sock"

    @staticmethod
    def _probe_unix_socket(socket_path: str, http_path: str) -> tuple[bool, str]:
        if not hasattr(socket, "AF_UNIX"):
            return False, "AF_UNIX is unavailable on this platform"
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(2.0)
        try:
            sock.connect(socket_path)
            req = f"GET {http_path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode("ascii")
            sock.sendall(req)
            chunks: list[bytes] = []
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                chunks.append(chunk)
            raw = b"".join(chunks).decode("utf-8", errors="replace")
            if "\r\n\r\n" in raw:
                header, body = raw.split("\r\n\r\n", 1)
            else:
                header, body = raw, ""
            status_ok = "200 OK" in header or "HTTP/1.0 200" in header or "HTTP/1.1 200" in header
            return status_ok, body
        except OSError as exc:
            return False, str(exc)
        finally:
            sock.close()

    @staticmethod
    def _probe_windows_pipe(pipe_path: str, http_path: str) -> tuple[bool, str]:
        if not os.path.exists(pipe_path):
            return False, f"Docker named pipe not found at {pipe_path}"
        try:
            with open(pipe_path, "r+b", buffering=0) as f:
                req = f"GET {http_path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode("ascii")
                f.write(req)
                raw = f.read(65536).decode("utf-8", errors="replace")
            if "\r\n\r\n" in raw:
                header, body = raw.split("\r\n\r\n", 1)
            else:
                header, body = raw, ""
            status_ok = "200 OK" in header or "HTTP/1.0 200" in header or "HTTP/1.1 200" in header
            return status_ok, body
        except OSError as exc:
            return False, str(exc)

    def _query_daemon(self, endpoint: str, http_path: str) -> tuple[bool, str]:
        target = endpoint or self._default_endpoint()
        if target.startswith("//./pipe/") or target.startswith(r"\\.\pipe\\") or platform.system() == "Windows":
            win_pipe = target.replace("/", "\\")
            return self._probe_windows_pipe(win_pipe, http_path)
        return self._probe_unix_socket(target, http_path)

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        if platform.system() == "Windows":
            if os.path.exists(r"\\.\pipe\docker_engine"):
                return [{"endpoint": "//./pipe/docker_engine", "transport": "named_pipe"}]
            return []
        sock = Path("/var/run/docker.sock")
        if sock.exists():
            return [{"endpoint": str(sock), "transport": "unix_socket"}]
        return []

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        endpoint = str(config.get("endpoint") or config.get("target") or self._default_endpoint())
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
        ok, info = self._query_daemon(val["endpoint"], "/_ping")
        if not ok:
            return {
                "ok": False,
                "scope": "container_level",
                "endpoint": val["endpoint"],
                "error": f"Docker daemon unreachable at {val['endpoint']}: {info}",
            }
        return {"ok": True, "scope": "container_level", "endpoint": val["endpoint"], "ping": info.strip()}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        if not val["valid"]:
            return {"ok": False, "scope": "container_level", "containers": [], "error": val["reason"]}
        ok, payload = self._query_daemon(val["endpoint"], "/containers/json?all=0")
        if not ok:
            return {
                "ok": False,
                "scope": "container_level",
                "containers": [],
                "error": f"Unable to list Docker containers: {payload}",
            }
        try:
            containers = json.loads(payload)
        except json.JSONDecodeError as exc:
            return {"ok": False, "scope": "container_level", "containers": [], "error": str(exc)}
        return {
            "ok": True,
            "scope": "container_level",
            "containers": containers if isinstance(containers, list) else [],
            "note": "Container metrics are isolated from host-level OS/systemd metrics.",
        }

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)
