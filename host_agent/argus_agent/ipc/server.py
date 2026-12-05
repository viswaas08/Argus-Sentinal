from __future__ import annotations

import hmac
import json
import os
import platform
import socket
from pathlib import Path
from typing import Any, Callable, Dict, Set
from pydantic import BaseModel, Field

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

    def __init__(self, expected_token: str) -> None:
        if len(expected_token) < 8:
            raise ValueError("IPC auth token must be at least 8 characters")
        self._expected_token = expected_token
        self._handlers: Dict[str, Callable[[Dict[str, Any]], Dict[str, Any]]] = {}

    def register(
        self, operation: str, handler: Callable[[Dict[str, Any]], Dict[str, Any]]
    ) -> None:
        if operation not in ALLOWED_IPC_OPERATIONS:
            raise ValueError(f"Cannot register non-allowlisted operation '{operation}'")
        self._handlers[operation] = handler

    def handle_raw(self, raw_json: str) -> str:
        if len(raw_json) > 65536:
            return IpcResponseModel(
                ok=False, operation="unknown", error="Payload exceeds 64KB limit"
            ).model_dump_json()

        try:
            req = IpcRequestModel.model_validate_json(raw_json)
        except Exception as exc:
            return IpcResponseModel(
                ok=False, operation="unknown", error=f"Invalid request schema: {exc}"
            ).model_dump_json()

        if not hmac.compare_digest(req.auth_token, self._expected_token):
            return IpcResponseModel(
                ok=False, operation=req.operation, error="Unauthorized IPC client"
            ).model_dump_json()

        if req.operation not in ALLOWED_IPC_OPERATIONS:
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
            return IpcResponseModel(ok=True, operation=req.operation, data=data).model_dump_json()
        except Exception as exc:
            return IpcResponseModel(
                ok=False, operation=req.operation, error=str(exc)
            ).model_dump_json()


def default_ipc_endpoint() -> str:
    if platform.system() == "Windows":
        return r"\\.\pipe\argus-sentinel-agent"
    return "/run/argus-agent/argus.sock"


def serve_unix_socket(socket_path: Path, router: LocalIpcRouter, stop_flag: Callable[[], bool]) -> None:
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
