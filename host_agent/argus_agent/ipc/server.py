from __future__ import annotations

import asyncio
import hmac
import json
import os
import platform
import secrets
import socket
import threading
from pathlib import Path
from typing import Any, Callable, Dict, Set
from pydantic import BaseModel, Field

from argus_agent import __version__
from argus_agent.collectors.system_collector import SystemCollector
from argus_agent.connectors.builtin_connectors import build_default_registry
from argus_agent.core.config import AgentConfig
from argus_agent.core.logging_system import StructuredLogger
from argus_agent.core.service_manager import get_service_status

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


def ensure_ipc_token(token_path: Path | None = None) -> str:
    path = token_path or default_ipc_token_path()
    if path.exists():
        existing = path.read_text(encoding="utf-8").strip()
        if len(existing) >= 16:
            return existing
    path.parent.mkdir(parents=True, exist_ok=True)
    token = secrets.token_hex(32)
    if platform.system() == "Windows":
        path.write_text(token, encoding="utf-8")
    else:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.write(fd, token.encode("utf-8"))
        finally:
            os.close(fd)
        os.chmod(path, 0o600)
    return token


def build_default_ipc_router(cfg: AgentConfig, token: str) -> LocalIpcRouter:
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

    def _configure(p: Dict[str, Any]) -> Dict[str, Any]:
        iid = str(p.get("integrationId", f"int_{len(configured_integrations)+1}"))
        configured_integrations[iid] = {
            "integrationId": iid,
            "connector": str(p.get("connector", "")),
            "target": str(p.get("target", "")),
            "status": "Monitoring",
        }
        _save_integrations(configured_integrations)
        return {"configured": True, "integration": configured_integrations[iid]}

    def _disconnect(p: Dict[str, Any]) -> Dict[str, Any]:
        iid = str(p.get("integrationId", ""))
        removed = configured_integrations.pop(iid, None)
        _save_integrations(configured_integrations)
        return {"disconnected": removed is not None, "integrationId": iid}

    router.register("configure_integration", _configure)
    router.register("disconnect_integration", _disconnect)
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
    router.register(
        "request_safe_service_restart",
        lambda p: {"accepted": True, "mode": str(p.get("mode", "standard"))},
    )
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


def serve_windows_named_pipe(
    pipe_name: str, router: LocalIpcRouter, stop_flag: Callable[[], bool]
) -> None:
    """Serves allowlisted IPC over a Windows Named Pipe using pywin32."""
    if platform.system() != "Windows":
        raise RuntimeError("Windows Named Pipes are only used on Windows hosts")
    import pywintypes
    import win32file
    import win32pipe

    while not stop_flag():
        pipe = win32pipe.CreateNamedPipe(
            pipe_name,
            win32pipe.PIPE_ACCESS_DUPLEX,
            win32pipe.PIPE_TYPE_MESSAGE | win32pipe.PIPE_READMODE_MESSAGE | win32pipe.PIPE_WAIT,
            win32pipe.PIPE_UNLIMITED_INSTANCES,
            65536,
            65536,
            500,
            None,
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
    cfg: AgentConfig, stop_flag: Callable[[], bool]
) -> threading.Thread:
    token = ensure_ipc_token()
    router = build_default_ipc_router(cfg, token)

    def _target() -> None:
        if platform.system() == "Windows":
            serve_windows_named_pipe(default_ipc_endpoint(), router, stop_flag)
        else:
            serve_unix_socket(Path(default_ipc_endpoint()), router, stop_flag)

    t = threading.Thread(target=_target, name="argus-ipc-server", daemon=True)
    t.start()
    return t
