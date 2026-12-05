from __future__ import annotations

import asyncio
import hmac
import json
import os
import platform
import secrets
import socket
import struct
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Set
from urllib.parse import urlparse
from pydantic import BaseModel, Field

IPC_PROTOCOL_VERSION = "1.0"
MAX_IPC_FRAME_BYTES = 65536
IPC_IO_TIMEOUT_SECONDS = 5.0
ERROR_PIPE_CONNECTED = 535
ERROR_IO_PENDING = 997
ERROR_BROKEN_PIPE = 109
ERROR_NO_DATA = 232
ERROR_PIPE_NOT_CONNECTED = 233
_CLIENT_DISCONNECT_WIN_ERRORS = {ERROR_BROKEN_PIPE, ERROR_NO_DATA, ERROR_PIPE_NOT_CONNECTED}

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
from argus_agent.core.logging_system import StructuredLogger, resolve_log_dir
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
    protocolVersion: str = IPC_PROTOCOL_VERSION
    requestId: str = ""
    correlationId: str = ""
    operation: str
    auth_token: str = Field(min_length=8)
    params: Dict[str, Any] = Field(default_factory=dict)


class IpcResponseModel(BaseModel):
    protocolVersion: str = IPC_PROTOCOL_VERSION
    requestId: str = ""
    correlationId: str = ""
    ok: bool
    operation: str
    data: Dict[str, Any] = Field(default_factory=dict)
    error: str = ""


def encode_ipc_frame(payload: str | bytes) -> bytes:
    raw = payload.encode("utf-8") if isinstance(payload, str) else payload
    if not raw or len(raw) > MAX_IPC_FRAME_BYTES:
        raise ValueError(f"IPC frame size {len(raw)} out of bounds (1..{MAX_IPC_FRAME_BYTES})")
    return struct.pack("!I", len(raw)) + raw


def read_ipc_frame(read_exact: Callable[[int], bytes]) -> bytes:
    header = read_exact(4)
    if len(header) < 4:
        raise EOFError("Client disconnected before sending 4-byte frame length")
    (length,) = struct.unpack("!I", header)
    if length <= 0 or length > MAX_IPC_FRAME_BYTES:
        raise ValueError(f"IPC frame length {length} exceeds allowed bounds (1..{MAX_IPC_FRAME_BYTES})")
    payload = read_exact(length)
    if len(payload) < length:
        raise EOFError(f"Truncated IPC frame: expected {length} bytes, got {len(payload)}")
    return payload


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
        t0 = time.perf_counter()
        corr = self._slog.new_correlation_id()
        if len(raw_json.encode("utf-8", errors="ignore")) > MAX_IPC_FRAME_BYTES:
            return IpcResponseModel(
                ok=False, operation="unknown", correlationId=corr, error="Payload exceeds 64KB limit"
            ).model_dump_json()

        try:
            req = IpcRequestModel.model_validate_json(raw_json)
        except Exception as exc:
            self._slog.log("ipc", "WARNING", "ipc-server", "parse_request", f"Invalid schema: {exc}", correlation_id=corr, status="failed")
            return IpcResponseModel(
                ok=False, operation="unknown", correlationId=corr, error=f"Invalid request schema: {exc}"
            ).model_dump_json()

        corr = req.correlationId or corr
        req_id = req.requestId
        self._slog.log("ipc", "DEBUG", "ipc-server", "request_received", f"Received IPC operation={req.operation}", correlation_id=corr, status="ok")

        if req.protocolVersion != IPC_PROTOCOL_VERSION:
            self._slog.log("ipc", "WARNING", "ipc-server", req.operation, f"Unsupported protocolVersion={req.protocolVersion}", correlation_id=corr, status="rejected", error_code="UNSUPPORTED_PROTOCOL")
            return IpcResponseModel(
                protocolVersion=IPC_PROTOCOL_VERSION,
                requestId=req_id,
                correlationId=corr,
                ok=False,
                operation=req.operation,
                error=f"Unsupported protocol version '{req.protocolVersion}'; expected '{IPC_PROTOCOL_VERSION}'",
            ).model_dump_json()

        if not hmac.compare_digest(req.auth_token, self._expected_token):
            self._slog.log("ipc", "WARNING", "ipc-server", req.operation, "Unauthorized IPC client", correlation_id=corr, status="rejected", error_code="UNAUTHORIZED")
            return IpcResponseModel(
                protocolVersion=IPC_PROTOCOL_VERSION,
                requestId=req_id,
                correlationId=corr,
                ok=False,
                operation=req.operation,
                error="Unauthorized IPC client",
            ).model_dump_json()

        if req.operation not in ALLOWED_IPC_OPERATIONS:
            self._slog.log("ipc", "WARNING", "ipc-server", req.operation, "Forbidden IPC operation", correlation_id=corr, status="rejected", error_code="FORBIDDEN")
            return IpcResponseModel(
                protocolVersion=IPC_PROTOCOL_VERSION,
                requestId=req_id,
                correlationId=corr,
                ok=False,
                operation=req.operation,
                error=f"Operation '{req.operation}' is not permitted",
            ).model_dump_json()

        handler = self._handlers.get(req.operation)
        if not handler:
            return IpcResponseModel(
                protocolVersion=IPC_PROTOCOL_VERSION,
                requestId=req_id,
                correlationId=corr,
                ok=False,
                operation=req.operation,
                error=f"Operation '{req.operation}' has no registered handler",
            ).model_dump_json()

        try:
            self._slog.log("ipc", "DEBUG", "ipc-server", "auth_ok", f"Dispatching IPC handler {req.operation}", correlation_id=corr, status="ok")
            data = handler(req.params)
            dur = (time.perf_counter() - t0) * 1000
            self._slog.log("ipc", "DEBUG", "ipc-server", req.operation, f"IPC {req.operation} succeeded", correlation_id=corr, status="ok", duration_ms=dur)
            return IpcResponseModel(
                protocolVersion=IPC_PROTOCOL_VERSION,
                requestId=req_id,
                correlationId=corr,
                ok=True,
                operation=req.operation,
                data=data,
            ).model_dump_json()
        except Exception as exc:
            dur = (time.perf_counter() - t0) * 1000
            self._slog.log("ipc", "ERROR", "ipc-server", req.operation, f"IPC {req.operation} failed: {exc}", correlation_id=corr, status="failed", duration_ms=dur)
            return IpcResponseModel(
                protocolVersion=IPC_PROTOCOL_VERSION,
                requestId=req_id,
                correlationId=corr,
                ok=False,
                operation=req.operation,
                error=str(exc),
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
        return {
            "accepted": True,
            "action": "config_reload",
            "reloaded": reload_event is not None,
            "restartedProcess": False,
            "mode": str(p.get("mode", "standard")),
        }

    router.register("configure_integration", _configure)
    router.register("disconnect_integration", _disconnect)
    router.register("claim_enrollment", _claim_enrollment)
    router.register(
        "get_agent_diagnostics",
        lambda _p: {
            "version": __version__,
            "dataDir": str(cfg.data_dir),
            "logDir": str(resolve_log_dir(cfg.data_dir)),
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
    socket_path: Path,
    router: LocalIpcRouter,
    stop_flag: Callable[[], bool],
    on_ready: Optional[Callable[[], None]] = None,
) -> None:
    """Serves allowlisted length-prefixed IPC over a restricted 0660 Unix Domain Socket on Linux."""
    if platform.system() == "Windows":
        raise RuntimeError("Unix Domain Sockets are only used on POSIX/Linux hosts")
    if socket_path.exists():
        socket_path.unlink()
    socket_path.parent.mkdir(parents=True, exist_ok=True)
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(str(socket_path))
    os.chmod(socket_path, 0o660)
    srv.listen(8)
    srv.settimeout(0.25)
    if on_ready is not None:
        on_ready()
    try:
        while not stop_flag():
            try:
                conn, _ = srv.accept()
            except socket.timeout:
                continue
            with conn:
                conn.settimeout(IPC_IO_TIMEOUT_SECONDS)

                def _read_exact(n: int) -> bytes:
                    chunks: list[bytes] = []
                    remaining = n
                    while remaining > 0:
                        chunk = conn.recv(remaining)
                        if not chunk:
                            break
                        chunks.append(chunk)
                        remaining -= len(chunk)
                    return b"".join(chunks)

                try:
                    raw_frame = read_ipc_frame(_read_exact)
                    try:
                        text = raw_frame.decode("utf-8")
                    except UnicodeDecodeError:
                        resp_json = IpcResponseModel(
                            ok=False, operation="unknown", error="Invalid UTF-8 in IPC request"
                        ).model_dump_json()
                    else:
                        resp_json = router.handle_raw(text)
                    conn.sendall(encode_ipc_frame(resp_json))
                except (EOFError, BrokenPipeError, ConnectionResetError, ValueError):
                    continue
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


def _connect_named_pipe_overlapped(
    pipe_handle: Any,
    overlapped: Any,
    stop_flag: Callable[[], bool],
    win32pipe_mod: Any,
    win32event_mod: Any,
    win32file_mod: Any,
    pywintypes_mod: Any,
) -> bool:
    """Wait for a client on an overlapped named pipe, handling ERROR_PIPE_CONNECTED (535) and clean shutdown."""
    win32event_mod.ResetEvent(overlapped.hEvent)
    try:
        rc = win32pipe_mod.ConnectNamedPipe(pipe_handle, overlapped)
        if rc == 0:
            return True
    except pywintypes_mod.error as exc:
        if exc.winerror == ERROR_PIPE_CONNECTED:
            return True
        if exc.winerror != ERROR_IO_PENDING:
            raise

    while not stop_flag():
        wait_res = win32event_mod.WaitForSingleObject(overlapped.hEvent, 250)
        if wait_res == win32event_mod.WAIT_OBJECT_0:
            return True
    try:
        win32file_mod.CancelIo(pipe_handle)
    except Exception:
        pass
    return False


def _wait_overlapped(
    pipe_handle: Any,
    ov: Any,
    deadline: float,
    timeout_msg: str,
    win32file_mod: Any,
    win32event_mod: Any,
) -> int:
    ms_left = max(1, int((deadline - time.monotonic()) * 1000))
    if win32event_mod.WaitForSingleObject(ov.hEvent, ms_left) != win32event_mod.WAIT_OBJECT_0:
        try:
            win32file_mod.CancelIo(pipe_handle)
        except Exception:
            pass
        raise TimeoutError(timeout_msg)
    return int(win32file_mod.GetOverlappedResult(pipe_handle, ov, False))


def _read_pipe_exact_chunked(
    pipe_handle: Any,
    num_bytes: int,
    timeout_s: float,
    win32file_mod: Any,
    win32event_mod: Any,
    pywintypes_mod: Any,
) -> bytes:
    buf = bytearray()
    deadline = time.monotonic() + timeout_s
    while len(buf) < num_bytes:
        remaining = num_bytes - len(buf)
        read_buf = win32file_mod.AllocateReadBuffer(remaining)
        ov = pywintypes_mod.OVERLAPPED()
        ov.hEvent = win32event_mod.CreateEvent(None, True, False, None)
        try:
            try:
                rc, data = win32file_mod.ReadFile(pipe_handle, read_buf, ov)
                if rc == ERROR_IO_PENDING:
                    n_read = _wait_overlapped(
                        pipe_handle,
                        ov,
                        deadline,
                        "Timed out reading IPC request from Named Pipe",
                        win32file_mod,
                        win32event_mod,
                    )
                else:
                    n_read = len(data)
            except pywintypes_mod.error as exc:
                if exc.winerror != ERROR_IO_PENDING:
                    raise
                n_read = _wait_overlapped(
                    pipe_handle,
                    ov,
                    deadline,
                    "Timed out reading IPC request from Named Pipe",
                    win32file_mod,
                    win32event_mod,
                )
            if n_read <= 0:
                break
            buf.extend(bytes(read_buf)[:n_read])
        finally:
            win32file_mod.CloseHandle(ov.hEvent)
    return bytes(buf)


def _write_pipe_all_overlapped(
    pipe_handle: Any,
    payload: bytes,
    timeout_s: float,
    win32file_mod: Any,
    win32event_mod: Any,
    pywintypes_mod: Any,
) -> None:
    offset = 0
    deadline = time.monotonic() + timeout_s
    while offset < len(payload):
        ov = pywintypes_mod.OVERLAPPED()
        ov.hEvent = win32event_mod.CreateEvent(None, True, False, None)
        try:
            try:
                rc, written = win32file_mod.WriteFile(pipe_handle, payload[offset:], ov)
                if rc == ERROR_IO_PENDING:
                    written = _wait_overlapped(
                        pipe_handle,
                        ov,
                        deadline,
                        "Timed out writing IPC response to Named Pipe",
                        win32file_mod,
                        win32event_mod,
                    )
            except pywintypes_mod.error as exc:
                if exc.winerror != ERROR_IO_PENDING:
                    raise
                written = _wait_overlapped(
                    pipe_handle,
                    ov,
                    deadline,
                    "Timed out writing IPC response to Named Pipe",
                    win32file_mod,
                    win32event_mod,
                )
            if written <= 0:
                raise OSError("WriteFile wrote 0 bytes to Named Pipe")
            offset += written
        finally:
            win32file_mod.CloseHandle(ov.hEvent)


def serve_windows_named_pipe(
    pipe_name: str,
    router: LocalIpcRouter,
    stop_flag: Callable[[], bool],
    on_ready: Optional[Callable[[], None]] = None,
) -> None:
    """Serves allowlisted length-prefixed IPC over a Windows Named Pipe with explicit least-privilege ACLs."""
    if platform.system() != "Windows":
        raise RuntimeError("Windows Named Pipes are only used on Windows hosts")
    import pywintypes
    import win32event
    import win32file
    import win32pipe

    sec_attrs = build_windows_pipe_security_attributes()
    slog = router._slog
    ready_signaled = False
    connect_event = win32event.CreateEvent(None, True, False, None)
    try:
        while not stop_flag():
            pipe = win32pipe.CreateNamedPipe(
                pipe_name,
                win32pipe.PIPE_ACCESS_DUPLEX | win32file.FILE_FLAG_OVERLAPPED,
                win32pipe.PIPE_TYPE_BYTE | win32pipe.PIPE_READMODE_BYTE | win32pipe.PIPE_WAIT,
                win32pipe.PIPE_UNLIMITED_INSTANCES,
                MAX_IPC_FRAME_BYTES + 16,
                MAX_IPC_FRAME_BYTES + 16,
                500,
                sec_attrs,
            )
            if not ready_signaled:
                ready_signaled = True
                slog.log("ipc", "INFO", "ipc-server", "pipe_created", f"Named Pipe bound at {pipe_name}")
                if on_ready is not None:
                    on_ready()

            ov = pywintypes.OVERLAPPED()
            ov.hEvent = connect_event
            try:
                connected = _connect_named_pipe_overlapped(
                    pipe, ov, stop_flag, win32pipe, win32event, win32file, pywintypes
                )
                if not connected:
                    break
                slog.log("ipc", "DEBUG", "ipc-server", "client_connected", "IPC client connected to Named Pipe")

                raw_frame = read_ipc_frame(
                    lambda n: _read_pipe_exact_chunked(
                        pipe, n, IPC_IO_TIMEOUT_SECONDS, win32file, win32event, pywintypes
                    )
                )
                try:
                    req_text = raw_frame.decode("utf-8")
                except UnicodeDecodeError:
                    resp_json = IpcResponseModel(
                        ok=False, operation="unknown", error="Invalid UTF-8 in IPC request"
                    ).model_dump_json()
                else:
                    resp_json = router.handle_raw(req_text)

                framed_resp = encode_ipc_frame(resp_json)
                _write_pipe_all_overlapped(
                    pipe, framed_resp, IPC_IO_TIMEOUT_SECONDS, win32file, win32event, pywintypes
                )
                try:
                    win32file.FlushFileBuffers(pipe)
                except pywintypes.error:
                    pass
                slog.log("ipc", "DEBUG", "ipc-server", "response_written", "Framed IPC response flushed to client")
            except (EOFError, TimeoutError, ValueError) as exc:
                slog.log("ipc", "WARNING", "ipc-server", "client_error", f"IPC client protocol error: {exc}", status="failed")
            except pywintypes.error as exc:
                if exc.winerror in _CLIENT_DISCONNECT_WIN_ERRORS:
                    slog.log("ipc", "DEBUG", "ipc-server", "client_disconnected", f"IPC client disconnected (winerror={exc.winerror})")
                else:
                    slog.log("ipc", "ERROR", "ipc-server", "pipe_error", f"Win32 Named Pipe error ({exc.winerror}): {exc}", status="failed", error_code=str(exc.winerror))
            finally:
                try:
                    win32pipe.DisconnectNamedPipe(pipe)
                except Exception:
                    pass
                win32file.CloseHandle(pipe)
    finally:
        win32file.CloseHandle(connect_event)
        slog.log("ipc", "INFO", "ipc-server", "server_shutdown", "Named Pipe IPC server stopped")


class IpcServerManager:
    """Supervised IPC server manager tracking readiness, lifecycle state, and bounded restarts."""

    def __init__(
        self,
        cfg: AgentConfig,
        stop_flag: Callable[[], bool],
        reload_event: Optional[threading.Event] = None,
        max_restarts: int = 5,
    ) -> None:
        self._cfg = cfg
        self._stop_flag = stop_flag
        self._reload_event = reload_event
        self._max_restarts = max_restarts
        self._ready_event = threading.Event()
        self._slog = StructuredLogger(resolve_log_dir(cfg.data_dir))
        self._slog.ensure_initialized()
        self.state: str = "starting"
        self.last_error: str = ""
        self.thread: Optional[threading.Thread] = None

    def start(self) -> threading.Thread:
        token = ensure_ipc_token()
        router = build_default_ipc_router(self._cfg, token, reload_event=self._reload_event)
        self._slog.log("ipc", "INFO", "ipc-server", "server_start_requested", f"Starting IPC server on {default_ipc_endpoint()}")

        def _mark_ready() -> None:
            self.state = "ready"
            self._ready_event.set()

        def _supervised_target() -> None:
            restarts = 0
            while not self._stop_flag():
                try:
                    if platform.system() == "Windows":
                        serve_windows_named_pipe(default_ipc_endpoint(), router, self._stop_flag, on_ready=_mark_ready)
                    else:
                        serve_unix_socket(Path(default_ipc_endpoint()), router, self._stop_flag, on_ready=_mark_ready)
                    self.state = "stopped"
                    return
                except Exception as exc:
                    self.last_error = str(exc)
                    restarts += 1
                    self._slog.log(
                        "ipc",
                        "ERROR",
                        "ipc-server",
                        "server_failed",
                        f"IPC server crashed (attempt {restarts}/{self._max_restarts}): {exc}",
                        status="failed",
                    )
                    if restarts >= self._max_restarts or self._stop_flag():
                        self.state = "failed"
                        return
                    self.state = "starting"
                    time.sleep(min(0.5 * (2 ** (restarts - 1)), 8.0))
            self.state = "stopped"

        t = threading.Thread(target=_supervised_target, name="argus-ipc-server", daemon=True)
        self.thread = t
        t.start()
        return t

    def wait_ready(self, timeout: float = 5.0) -> bool:
        return self._ready_event.wait(timeout)

    def join(self, timeout: float = 5.0) -> None:
        self.state = "stopping"
        if self.thread is not None:
            self.thread.join(timeout=timeout)
            if not self.thread.is_alive() and self.state == "stopping":
                self.state = "stopped"


def start_ipc_server_thread(
    cfg: AgentConfig,
    stop_flag: Callable[[], bool],
    reload_event: Optional[threading.Event] = None,
) -> IpcServerManager:
    mgr = IpcServerManager(cfg, stop_flag, reload_event=reload_event)
    mgr.start()
    return mgr
