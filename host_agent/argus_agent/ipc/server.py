from __future__ import annotations

import asyncio
import hmac
import json
import os
import platform
import secrets
import socket
import subprocess
import threading
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Set
from urllib.parse import urlparse
from pydantic import BaseModel, Field

from argus_agent import __version__
from argus_agent.authentication.enrollment import claim_enrollment
from argus_agent.collectors.system_collector import SystemCollector
from argus_agent.connectors.builtin_connectors import build_default_registry
from argus_agent.core.config import (
    AgentConfig,
    DatabaseMonitorConfig,
    HttpEndpointConfig,
    save_agent_config,
)
from argus_agent.core.logging_system import StructuredLogger
from argus_agent.core.service_manager import get_service_status
from argus_agent.security.credentials import CredentialStore

ALLOWED_IPC_OPERATIONS: Set[str] = {
    "get_service_status",
    "get_machine_information",
    "get_registration_status",
    "discover_applications",
    "discover_docker",
    "list_integrations",
    "test_integration",
    "configure_integration",
    "disconnect_integration",
    "claim_enrollment",
    "get_agent_diagnostics",
    "check_updates",
    "request_safe_service_restart",
}


class IpcRequestModel(BaseModel):
    operation: str
    auth_token: str = Field(min_length=8)
    params: Dict[str, Any] = Field(default_factory=dict)


class IpcResponseModel(BaseModel):
    ok: bool
    operation: str
    data: Dict[str, Any] = Field(default_factory=dict)
    error: str = ""


class LocalIpcRouter:
    """Strict allowlisted IPC request router with constant-time token verification."""

    def __init__(self, expected_token: str, slog: StructuredLogger | None = None) -> None:
        if len(expected_token) < 8:
            raise ValueError("IPC auth token must be at least 8 characters")
        self._expected_token = expected_token
        self._handlers: Dict[str, Callable[[Dict[str, Any]], Dict[str, Any]]] = {}
        self._slog = slog or StructuredLogger()

    def register(
        self, operation: str, handler: Callable[[Dict[str, Any]], Dict[str, Any]]
    ) -> None:
        if operation not in ALLOWED_IPC_OPERATIONS:
            raise ValueError(f"Cannot register non-allowlisted operation '{operation}'")
        self._handlers[operation] = handler

    def handle_raw(self, raw_json: str) -> str:
        import time

        t0 = time.perf_counter()
        corr = self._slog.new_correlation_id()
        if len(raw_json) > 65536:
            return IpcResponseModel(
                ok=False, operation="unknown", error="Payload exceeds 64KB limit"
            ).model_dump_json()

        try:
            req = IpcRequestModel.model_validate_json(raw_json)
        except Exception as exc:
            self._slog.log("ipc", "WARNING", "ipc-server", "parse_request", f"Invalid schema: {exc}", correlation_id=corr, status="failed")
            return IpcResponseModel(
                ok=False, operation="unknown", error=f"Invalid request schema: {exc}"
            ).model_dump_json()

        if not hmac.compare_digest(req.auth_token, self._expected_token):
            self._slog.log("ipc", "WARNING", "ipc-server", req.operation, "Unauthorized IPC client", correlation_id=corr, status="rejected", error_code="UNAUTHORIZED")
            return IpcResponseModel(
                ok=False, operation=req.operation, error="Unauthorized IPC client"
            ).model_dump_json()

        if req.operation not in ALLOWED_IPC_OPERATIONS:
            self._slog.log("ipc", "WARNING", "ipc-server", req.operation, "Forbidden IPC operation", correlation_id=corr, status="rejected", error_code="FORBIDDEN")
            return IpcResponseModel(
                ok=False,
                operation=req.operation,
                error=f"Operation '{req.operation}' is not permitted",
            ).model_dump_json()

        handler = self._handlers.get(req.operation)
        if not handler:
            return IpcResponseModel(
                ok=False,
                operation=req.operation,
                error=f"Operation '{req.operation}' has no registered handler",
            ).model_dump_json()

        try:
            data = handler(req.params)
            dur = (time.perf_counter() - t0) * 1000
            self._slog.log("ipc", "DEBUG", "ipc-server", req.operation, f"IPC {req.operation} succeeded", correlation_id=corr, status="ok", duration_ms=dur)
            return IpcResponseModel(ok=True, operation=req.operation, data=data).model_dump_json()
        except Exception as exc:
            dur = (time.perf_counter() - t0) * 1000
            self._slog.log("ipc", "ERROR", "ipc-server", req.operation, f"IPC {req.operation} failed: {exc}", correlation_id=corr, status="failed", duration_ms=dur)
            return IpcResponseModel(
                ok=False, operation=req.operation, error=str(exc)
            ).model_dump_json()


def default_ipc_endpoint() -> str:
    if platform.system() == "Windows":
        return r"\\.\pipe\argus-sentinel-agent"
    return "/run/argus-agent/argus.sock"


def default_ipc_token_path() -> Path:
    if platform.system() == "Windows":
        base = Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "ArgusSentinel"
        return base / "ipc_token"
    return Path("/etc/argus-agent/ipc_token")


def apply_windows_token_acl(path: Path) -> None:
    """Restrict Windows IPC token file ACLs to SYSTEM, LocalService, Administrators, and read-only INTERACTIVE."""
    if platform.system() != "Windows":
        return
    subprocess.run(
        [
            "icacls",
            str(path),
            "/inheritance:r",
            "/grant",
            "NT AUTHORITY\\SYSTEM:(F)",
            "/grant",
            "NT AUTHORITY\\LocalService:(F)",
            "/grant",
            "BUILTIN\\Administrators:(F)",
            "/grant",
            "NT AUTHORITY\\INTERACTIVE:(R)",
            "/Q",
        ],
        capture_output=True,
        check=False,
    )


def ensure_ipc_token(token_path: Path | None = None) -> str:
    path = token_path or default_ipc_token_path()
    if path.exists():
        existing = path.read_text(encoding="utf-8").strip()
        if len(existing) >= 16:
            if platform.system() == "Windows":
                apply_windows_token_acl(path)
            return existing
    path.parent.mkdir(parents=True, exist_ok=True)
    token = secrets.token_hex(32)
    if platform.system() == "Windows":
        tmp = path.with_suffix(".tmp")
        tmp.write_text(token, encoding="utf-8")
        tmp.replace(path)
        apply_windows_token_acl(path)
    else:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.write(fd, token.encode("utf-8"))
        finally:
            os.close(fd)
        os.chmod(path, 0o600)
    return token


def build_default_ipc_router(
    cfg: AgentConfig,
    token: str,
    reload_event: Optional[threading.Event] = None,
) -> LocalIpcRouter:
    router = LocalIpcRouter(token)
    collector = SystemCollector()
    registry = build_default_registry()
    integrations_path = cfg.data_dir / "integrations.json"

    def _load_integrations() -> Dict[str, Dict[str, Any]]:
        if integrations_path.is_file() and not integrations_path.is_symlink():
            try:
                return json.loads(integrations_path.read_text(encoding="utf-8"))
            except Exception:
                return {}
        return {}

    def _save_integrations(data: Dict[str, Dict[str, Any]]) -> None:
        integrations_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = integrations_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp.replace(integrations_path)

    configured_integrations: Dict[str, Dict[str, Any]] = _load_integrations()

    router.register(
        "get_service_status",
        lambda _p: {**get_service_status(), "version": __version__, "healthy": True},
    )
    router.register("get_machine_information", lambda _p: collector.collect_os_info())
    router.register(
        "get_registration_status",
        lambda _p: {
            "registered": bool(cfg.agent_id and cfg.org_id),
            "agentId": cfg.agent_id,
            "orgId": cfg.org_id,
        },
    )
    router.register(
        "discover_applications",
        lambda p: {
            "connector": "http",
            "items": asyncio.run(registry.get("http").discover(p)),
        },
    )
    router.register(
        "discover_docker",
        lambda p: {
            "connector": "docker",
            "items": asyncio.run(registry.get("docker").discover(p)),
        },
    )
    router.register(
        "list_integrations",
        lambda _p: {"connectors": registry.list_all(), "configured": list(configured_integrations.values())},
    )
    router.register(
        "test_integration",
        lambda p: asyncio.run(registry.get(str(p.get("connector", "http"))).test_connection(p)),
    )

    def _sync_cfg_integrations() -> None:
        http_eps: list[HttpEndpointConfig] = []
        db_mons: list[DatabaseMonitorConfig] = []
        services: list[str] = []
        for entry in configured_integrations.values():
            if entry.get("status") != "Monitoring":
                continue
            conn_type = str(entry.get("connector", ""))
            tgt = str(entry.get("target", ""))
            iid = str(entry.get("integrationId", ""))
            if conn_type == "http" and tgt:
                http_eps.append(HttpEndpointConfig(id=iid, name=tgt, url=tgt))
            elif conn_type == "database" and tgt:
                parsed = urlparse(tgt if "://" in tgt else f"postgres://{tgt}")
                db_mons.append(
                    DatabaseMonitorConfig(
                        id=iid,
                        name=tgt,
                        engine=parsed.scheme if parsed.scheme in {"postgres", "mysql", "mssql"} else "postgres",
                        host=parsed.hostname or tgt,
                        port=parsed.port or 5432,
                    )
                )
            elif conn_type in {"windows", "linux"} and tgt:
                services.append(tgt)
        cfg.http_endpoints = http_eps
        cfg.database_monitors = db_mons
        cfg.allowed_services = services
        save_agent_config(cfg)
        if reload_event is not None:
            reload_event.set()

    def _configure(p: Dict[str, Any]) -> Dict[str, Any]:
        connector_name = str(p.get("connector", "http"))
        target = str(p.get("target", "")).strip()
        if not target:
            raise ValueError("Integration target is required")
        conn = registry.get(connector_name)
        val_input = dict(p)
        val_input.setdefault("url", target)
        val_input.setdefault("endpoint", target)
        val_input.setdefault("path", target)
        val = asyncio.run(conn.validate_configuration(val_input))
        if not val.get("valid", False):
            raise ValueError(str(val.get("reason") or f"Invalid configuration for {connector_name}"))

        iid = str(p.get("integrationId", f"int_{len(configured_integrations)+1}"))
        configured_integrations[iid] = {
            "integrationId": iid,
            "connector": connector_name,
            "target": target,
            "status": "Monitoring",
        }
        _save_integrations(configured_integrations)
        _sync_cfg_integrations()
        return {"configured": True, "integration": configured_integrations[iid]}

    def _disconnect(p: Dict[str, Any]) -> Dict[str, Any]:
        iid = str(p.get("integrationId", ""))
        removed = configured_integrations.pop(iid, None)
        _save_integrations(configured_integrations)
        if removed is not None:
            _sync_cfg_integrations()
        return {"disconnected": removed is not None, "integrationId": iid}

    def _claim_enrollment(p: Dict[str, Any]) -> Dict[str, Any]:
        raw_token = str(p.get("token", ""))
        org_id = str(p.get("orgId", ""))
        enrollment_id = str(p.get("enrollmentId", ""))
        project_id = str(p.get("projectId", ""))
        api_key = str(p.get("apiKey", ""))
        profile = str(p.get("profile", cfg.monitoring_profile or "standard"))
        if not (raw_token and org_id and enrollment_id and project_id and api_key):
            raise ValueError("Missing required enrollment fields (token, orgId, enrollmentId, projectId, apiKey)")
        store = CredentialStore(cfg.data_dir / "credentials.json")
        creds = claim_enrollment(
            project_id=project_id,
            api_key=api_key,
            org_id=org_id,
            enrollment_id=enrollment_id,
            raw_token=raw_token,
            cred_store=store,
        )
        cfg.agent_id = creds["agentId"]
        cfg.org_id = creds["orgId"]
        cfg.firebase_project_id = project_id
        cfg.firebase_api_key = api_key
        cfg.monitoring_profile = profile
        save_agent_config(cfg)
        if reload_event is not None:
            reload_event.set()
        return {"claimed": True, "agentId": creds["agentId"], "orgId": creds["orgId"]}

    def _request_reload(p: Dict[str, Any]) -> Dict[str, Any]:
        if reload_event is not None:
            reload_event.set()
        return {"accepted": True, "reloaded": reload_event is not None, "mode": str(p.get("mode", "standard"))}

    router.register("configure_integration", _configure)
    router.register("disconnect_integration", _disconnect)
    router.register("claim_enrollment", _claim_enrollment)
    router.register(
        "get_agent_diagnostics",
        lambda _p: {
            "version": __version__,
            "dataDir": str(cfg.data_dir),
            "ipcEndpoint": default_ipc_endpoint(),
            "platform": platform.system().lower(),
        },
    )
    router.register(
        "check_updates",
        lambda _p: {"currentVersion": __version__, "compatible": True, "updateAvailable": False},
    )
    router.register("request_safe_service_restart", _request_reload)
    return router


def serve_unix_socket(
    socket_path: Path, router: LocalIpcRouter, stop_flag: Callable[[], bool]
) -> None:
    """Serves allowlisted IPC over a restricted 0660 Unix Domain Socket on Linux."""
    if platform.system() == "Windows":
        raise RuntimeError("Unix Domain Sockets are only used on POSIX/Linux hosts")
    if socket_path.exists():
        socket_path.unlink()
    socket_path.parent.mkdir(parents=True, exist_ok=True)
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(str(socket_path))
    os.chmod(socket_path, 0o660)
    srv.listen(8)
    srv.settimeout(0.5)
    try:
        while not stop_flag():
            try:
                conn, _ = srv.accept()
            except socket.timeout:
                continue
            with conn:
                data = conn.recv(65536).decode("utf-8", errors="replace")
                resp = router.handle_raw(data)
                conn.sendall(resp.encode("utf-8"))
    finally:
        srv.close()
        if socket_path.exists():
            socket_path.unlink()


def build_windows_pipe_security_attributes():
    """Create a least-privilege SECURITY_ATTRIBUTES allowing SYSTEM/LocalService/Admins full access and INTERACTIVE read/write."""
    import ntsecuritycon
    import win32security

    sd = win32security.SECURITY_DESCRIPTOR()
    dacl = win32security.ACL()

    full_access = ntsecuritycon.FILE_ALL_ACCESS
    rw_pipe = ntsecuritycon.FILE_GENERIC_READ | ntsecuritycon.FILE_GENERIC_WRITE

    for sid_str, access in (
        ("S-1-5-18", full_access),      # NT AUTHORITY\SYSTEM
        ("S-1-5-19", full_access),      # NT AUTHORITY\LocalService
        ("S-1-5-32-544", full_access),  # BUILTIN\Administrators
        ("S-1-5-4", rw_pipe),           # NT AUTHORITY\INTERACTIVE (read/write only, no WRITE_DAC/OWNER)
    ):
        sid = win32security.ConvertStringSidToSid(sid_str)
        dacl.AddAccessAllowedAce(win32security.ACL_REVISION, access, sid)

    sd.SetSecurityDescriptorDacl(1, dacl, 0)
    sa = win32security.SECURITY_ATTRIBUTES()
    sa.SECURITY_DESCRIPTOR = sd
    sa.bInheritHandle = False
    return sa


def serve_windows_named_pipe(
    pipe_name: str, router: LocalIpcRouter, stop_flag: Callable[[], bool]
) -> None:
    """Serves allowlisted IPC over a Windows Named Pipe with explicit least-privilege ACLs."""
    if platform.system() != "Windows":
        raise RuntimeError("Windows Named Pipes are only used on Windows hosts")
    import pywintypes
    import win32file
    import win32pipe

    sec_attrs = build_windows_pipe_security_attributes()

    while not stop_flag():
        pipe = win32pipe.CreateNamedPipe(
            pipe_name,
            win32pipe.PIPE_ACCESS_DUPLEX,
            win32pipe.PIPE_TYPE_MESSAGE | win32pipe.PIPE_READMODE_MESSAGE | win32pipe.PIPE_WAIT,
            win32pipe.PIPE_UNLIMITED_INSTANCES,
            65536,
            65536,
            500,
            sec_attrs,
        )
        try:
            win32pipe.ConnectNamedPipe(pipe, None)
            _, raw_bytes = win32file.ReadFile(pipe, 65536)
            resp = router.handle_raw(raw_bytes.decode("utf-8", errors="replace"))
            win32file.WriteFile(pipe, resp.encode("utf-8"))
        except pywintypes.error:
            continue
        finally:
            try:
                win32pipe.DisconnectNamedPipe(pipe)
            except Exception:
                pass
            win32file.CloseHandle(pipe)


def start_ipc_server_thread(
    cfg: AgentConfig,
    stop_flag: Callable[[], bool],
    reload_event: Optional[threading.Event] = None,
) -> threading.Thread:
    token = ensure_ipc_token()
    router = build_default_ipc_router(cfg, token, reload_event=reload_event)

    def _target() -> None:
        if platform.system() == "Windows":
            serve_windows_named_pipe(default_ipc_endpoint(), router, stop_flag)
        else:
            serve_unix_socket(Path(default_ipc_endpoint()), router, stop_flag)

    t = threading.Thread(target=_target, name="argus-ipc-server", daemon=True)
    t.start()
    return t
