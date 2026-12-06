from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import urlparse

from argus_agent.collectors.app_collector import check_http_endpoints
from argus_agent.collectors.db_collector import check_databases
from argus_agent.collectors.system_collector import SystemCollector
from argus_agent.connectors.base import Connector, ConnectorRegistry
from argus_agent.connectors.docker_connector import DockerConnector
from argus_agent.core.config import DatabaseMonitorConfig, HttpEndpointConfig
from argus_agent.linux.linux_services import collect_systemd_services
from argus_agent.windows.win_services import collect_windows_services

_SECRET_PATTERN = re.compile(r"(password|secret|token|api_key)\s*[:=]\s*\S+", re.IGNORECASE)


def redact_sensitive(text: str) -> str:
    return _SECRET_PATTERN.sub(lambda m: f"{m.group(1)}=[REDACTED]", text)


class WindowsConnector(Connector):
    name = "windows"
    supported_platforms = ["windows"]
    capabilities = ["services", "processes", "cpu", "memory", "disk", "perf_counters"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return collect_windows_services(context.get("filterNames"))

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"valid": True}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"ok": True, "platform": "windows"}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        sc = SystemCollector()
        return {**sc.collect_cpu_memory(), "services": collect_windows_services(config.get("services"))}

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"ok": True}


class LinuxConnector(Connector):
    name = "linux"
    supported_platforms = ["linux"]
    capabilities = ["systemd", "processes", "cpu", "memory", "disk", "network"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return collect_systemd_services(context.get("filterNames"))

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"valid": True}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"ok": True, "platform": "linux"}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        sc = SystemCollector()
        return {**sc.collect_cpu_memory(), "services": collect_systemd_services(config.get("services"))}

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"ok": True}


class HttpConnector(Connector):
    name = "http"
    supported_platforms = ["windows", "linux"]
    capabilities = ["availability", "latency", "status_codes"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return context.get("endpoints", [])

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        url = str(config.get("url", ""))
        parsed = urlparse(url)
        return {"valid": parsed.scheme in {"http", "https"} and bool(parsed.netloc)}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        if not val["valid"]:
            return {"ok": False, "error": "Invalid HTTP/HTTPS URL"}
        ep = HttpEndpointConfig(id="test", name=str(config.get("name", "http")), url=config["url"])
        res = check_http_endpoints([ep])[0]
        return {"ok": res["available"], "result": res}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)


class LogFileConnector(Connector):
    name = "logs"
    supported_platforms = ["windows", "linux"]
    capabilities = ["explicit_paths", "bounded_tail", "redaction"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return [{"path": p} for p in context.get("explicitPaths", [])]

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        path_str = str(config.get("path", ""))
        return {"valid": bool(path_str) and ".." not in Path(path_str).parts}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        p = Path(str(config.get("path", "")))
        return {"ok": val["valid"] and p.exists() and p.is_file()}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        p = Path(str(config["path"]))
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()[-50:]
        return {"lines": [redact_sensitive(line) for line in lines]}

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)


class DatabaseConnector(Connector):
    name = "database"
    supported_platforms = ["windows", "linux"]
    capabilities = ["readonly_connectivity", "latency"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return []

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"valid": config.get("engine") in {"postgres", "mysql", "mssql"} and bool(config.get("host"))}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        mon = DatabaseMonitorConfig(
            id=str(config.get("id", "db")),
            name=str(config.get("name", "db")),
            engine=str(config.get("engine", "postgres")),
            host=str(config.get("host", "127.0.0.1")),
            port=int(config.get("port", 5432)),
            timeout_seconds=float(config.get("timeout_seconds", 2.0)),
        )
        res = check_databases([mon])[0]
        return {"ok": res["available"], "result": res}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)


class OpenTelemetryConnector(Connector):
    name = "otel"
    supported_platforms = ["windows", "linux"]
    capabilities = ["metrics", "traces", "logs"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return []

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"valid": str(config.get("endpoint", "")).startswith(("http://", "https://"))}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        return {"ok": val["valid"], "endpoint": config.get("endpoint", "")}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return {"ok": True, "endpoint": config.get("endpoint", "")}

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)


class BrowserConnector(Connector):
    name = "browser"
    supported_platforms = ["windows", "linux"]
    capabilities = ["restricted_readonly_availability"]

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return []

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        url = str(config.get("url", ""))
        parsed = urlparse(url)
        allowed = set(config.get("allowedOrigins", []))
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if parsed.scheme not in {"http", "https"}:
            return {"valid": False, "reason": "Only http/https URLs are allowed for browser checks"}
        if allowed and origin not in allowed:
            return {"valid": False, "reason": f"Origin '{origin}' is not in approved browser allowlist"}
        return {"valid": True}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        return {"ok": val["valid"], **val}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)


class SnmpConnector(Connector):
    name = "snmp"
    supported_platforms = ["windows", "linux"]
    capabilities = ["readonly_oids"]
    ALLOWED_OIDS = {"1.3.6.1.2.1.1.1.0", "1.3.6.1.2.1.1.3.0", "1.3.6.1.2.1.1.5.0"}

    async def discover(self, context: Dict[str, Any]) -> List[Dict[str, Any]]:
        return []

    async def validate_configuration(self, config: Dict[str, Any]) -> Dict[str, Any]:
        oids = set(config.get("oids", []))
        if not oids or not oids.issubset(self.ALLOWED_OIDS):
            return {"valid": False, "reason": "Only approved read-only OIDs are permitted"}
        return {"valid": bool(config.get("host"))}

    async def test_connection(self, config: Dict[str, Any]) -> Dict[str, Any]:
        val = await self.validate_configuration(config)
        return {"ok": val["valid"], **val}

    async def collect(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)

    async def health_check(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await self.test_connection(config)


def build_default_registry() -> ConnectorRegistry:
    reg = ConnectorRegistry()
    for conn in [
        WindowsConnector(),
        LinuxConnector(),
        DockerConnector(),
        HttpConnector(),
        LogFileConnector(),
        DatabaseConnector(),
        OpenTelemetryConnector(),
        BrowserConnector(),
        SnmpConnector(),
    ]:
        reg.register(conn)
    return reg


def recommend_connectors(target_type: str) -> List[str]:
    mapping = {
        "windows_service": ["windows"],
        "docker_api": ["docker", "http"],
        "website_no_api": ["browser"],
        "instrumented_app": ["otel"],
        "log_app": ["logs"],
    }
    return mapping.get(target_type, ["http"])
