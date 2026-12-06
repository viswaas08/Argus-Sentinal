"""Local managed service runner for Argus Runtime (Windows Service / Linux systemd)."""

from __future__ import annotations

import argparse
import json
import logging
import os
import platform
import signal
import sqlite3
import sys
import threading
import time
from dataclasses import dataclass
from http.server import ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Dict, Optional

from argus_runtime.ai.http_server import create_ai_http_handler, load_runtime_env
from argus_runtime.ai.service import ArgusAIService


def default_runtime_root() -> Path:
    if platform.system() == "Windows":
        program_data = os.environ.get("ProgramData", r"C:\ProgramData")
        return Path(program_data) / "ArgusSentinel" / "Runtime"
    return Path("/var/lib/argus-sentinel/runtime")


@dataclass(frozen=True)
class RuntimePaths:
    root: Path
    config_dir: Path
    logs_dir: Path
    state_dir: Path
    queue_dir: Path
    models_dir: Path
    queue_db: Path
    log_file: Path

    @classmethod
    def from_root(cls, root: Optional[Path] = None) -> "RuntimePaths":
        base = (root or default_runtime_root()).resolve()
        return cls(
            root=base,
            config_dir=base / "config",
            logs_dir=base / "logs",
            state_dir=base / "state",
            queue_dir=base / "queue",
            models_dir=base / "models",
            queue_db=base / "queue" / "runtime_queue.db",
            log_file=base / "logs" / "argus-runtime.log",
        )

    def ensure_directories(self) -> None:
        for directory in (
            self.root,
            self.config_dir,
            self.logs_dir,
            self.state_dir,
            self.queue_dir,
            self.models_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)


def init_runtime_queue(db_path: Path) -> None:
    """Initialize bounded SQLite persistence for offline sync and idempotency."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(db_path)) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS runtime_outbound_queue (
                event_id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at REAL NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS runtime_checkpoints (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        conn.commit()


def configure_runtime_logging(log_file: Path) -> logging.Logger:
    log_file.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("argus_runtime.service")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        handler = RotatingFileHandler(
            str(log_file), maxBytes=5 * 1024 * 1024, backupCount=5, encoding="utf-8"
        )
        formatter = logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s"
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)
    return logger


def build_health_report(paths: RuntimePaths, ai_service: Optional[ArgusAIService] = None) -> Dict[str, Any]:
    svc = ai_service or ArgusAIService()
    ai_status = svc.check_connectivity().model_dump()
    return {
        "service": "ArgusRuntime",
        "deploymentMode": "local_service",
        "cloudRunRequired": False,
        "platform": platform.system(),
        "architecture": platform.machine(),
        "rootPath": str(paths.root),
        "queueDbExists": paths.queue_db.is_file(),
        "adaptationLabs": ai_status,
        "workers": {
            "prediction": "ready",
            "detection": "ready",
            "recovery": "ready",
            "verification": "ready",
        },
        "timestamp": int(time.time()),
    }


def run_local_runtime_service(
    host: str = "127.0.0.1",
    port: int = 8787,
    root: Optional[Path] = None,
    stop_event: Optional[threading.Event] = None,
) -> None:
    load_runtime_env()
    paths = RuntimePaths.from_root(root)
    paths.ensure_directories()
    init_runtime_queue(paths.queue_db)
    logger = configure_runtime_logging(paths.log_file)

    ai_service = ArgusAIService()
    allowed_origin = os.environ.get("ARGUS_CORS_ORIGIN", "https://argus-sentinal.web.app")
    handler = create_ai_http_handler(ai_service, allowed_origin=allowed_origin)
    server = ThreadingHTTPServer((host, port), handler)
    server.timeout = 0.5

    local_stop = stop_event or threading.Event()

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %s; shutting down ArgusRuntime cleanly", signum)
        local_stop.set()

    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, _handle_signal)
        signal.signal(signal.SIGINT, _handle_signal)

    logger.info("ArgusRuntime listening on http://%s:%s (root=%s)", host, port, paths.root)
    try:
        while not local_stop.is_set():
            server.handle_request()
    finally:
        server.server_close()
        logger.info("ArgusRuntime stopped")


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Argus Sentinel Local Runtime Service")
    parser.add_argument("--service-run", action="store_true", help="Run the managed local runtime loop")
    parser.add_argument("--health", action="store_true", help="Print sanitized runtime health JSON")
    parser.add_argument("--enroll-stdin", action="store_true", help="Read one-time runtime enrollment JSON from stdin")
    parser.add_argument("--host", default="127.0.0.1", help="Loopback bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8787, help="Loopback HTTP port (default: 8787)")
    args = parser.parse_args(argv)

    paths = RuntimePaths.from_root()
    if args.health:
        paths.ensure_directories()
        init_runtime_queue(paths.queue_db)
        print(json.dumps(build_health_report(paths), indent=2))
        return 0

    if args.enroll_stdin:
        raw = sys.stdin.read().strip()
        payload = json.loads(raw) if raw else {}
        if not isinstance(payload, dict) or not payload.get("token") or not payload.get("orgId"):
            print(json.dumps({"ok": False, "error": "Invalid enrollment payload"}))
            return 2
        paths.ensure_directories()
        enrollment_meta = {
            "enrollmentId": str(payload.get("enrollmentId", "")),
            "orgId": str(payload.get("orgId", "")),
            "runtimeId": str(payload.get("runtimeId", "")),
            "enrolledAt": int(time.time()),
        }
        meta_path = paths.state_dir / "runtime_enrollment.json"
        meta_path.write_text(json.dumps(enrollment_meta, indent=2), encoding="utf-8")
        print(json.dumps({"ok": True, "runtimeId": enrollment_meta["runtimeId"], "orgId": enrollment_meta["orgId"]}))
        return 0

    run_local_runtime_service(host=args.host, port=args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
