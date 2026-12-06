from __future__ import annotations

import getpass
import json
import os
import platform
import re
import sys
import threading
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

LogLevel = Literal["DEBUG", "INFO", "WARNING", "ERROR"]
_LEVEL_ORDER: Dict[str, int] = {"DEBUG": 10, "INFO": 20, "WARNING": 30, "ERROR": 40}

LOG_FILES = {
    "connection-center": "connection-center.log",
    "installer": "installer.log",
    "host-agent": "host-agent.log",
    "ipc": "ipc.log",
    "recovery": "recovery.log",
    "errors": "errors.log",
}

_SECRET_PATTERNS = [
    re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
    re.compile(r"(SNT1\.[A-Za-z0-9]+)", re.IGNORECASE),
    re.compile(
        r'("(?:auth_token|idToken|refreshToken|token|password|apiKey|api_key|secret|privateKey)"\s*:\s*")[^"]*(")',
        re.IGNORECASE,
    ),
    re.compile(r"((?:password|secret|token|api_key|auth_token)\s*[:=]\s*)\S+", re.IGNORECASE),
]


def redact_secrets(text: str) -> str:
    out = text
    for pat in _SECRET_PATTERNS:
        if pat.groups == 2:
            out = pat.sub(r"\1[REDACTED]\2", out)
        elif pat.groups == 1:
            if "SNT1" in pat.pattern:
                out = pat.sub("SNT1.[REDACTED]", out)
            else:
                out = pat.sub(r"\1[REDACTED]", out)
    return out


def default_log_dir() -> Path:
    override = os.environ.get("ARGUS_LOG_DIR")
    if override:
        return Path(override)
    data_override = os.environ.get("ARGUS_DATA_DIR")
    if data_override:
        return Path(data_override) / "logs"
    if platform.system() == "Windows":
        base = Path(os.environ.get("ProgramData", r"C:\ProgramData"))
        return base / "ArgusSentinel" / "logs"
    return Path("/var/lib/argus-agent/logs")


def resolve_log_dir(data_dir: Path | None = None) -> Path:
    override = os.environ.get("ARGUS_LOG_DIR")
    if override:
        return Path(override)
    data_override = os.environ.get("ARGUS_DATA_DIR")
    if data_override:
        return Path(data_override) / "logs"
    if data_dir is not None:
        return Path(data_dir) / "logs"
    return default_log_dir()


class StructuredLogger:
    """Thread-safe, rotating, secret-redacting JSON-lines logger for Argus Sentinel."""

    def __init__(
        self,
        log_dir: Path | None = None,
        enabled: bool = True,
        min_level: LogLevel = "INFO",
        max_bytes: int = 5 * 1024 * 1024,
        retention_days: int = 14,
    ) -> None:
        self.log_dir = Path(log_dir) if log_dir else default_log_dir()
        self.enabled = enabled
        self.min_level: LogLevel = min_level
        self.max_bytes = max_bytes
        self.retention_days = retention_days
        self._lock = threading.Lock()
        self.last_error: Optional[str] = None
        self.initialized: bool = False

    def _emit_fallback_diagnostic(self, op: str, path: Path, exc: BaseException, correlation_id: str) -> None:
        identity = "unknown"
        try:
            identity = getpass.getuser()
        except Exception:
            pass
        winerror = getattr(exc, "winerror", None) or getattr(exc, "errno", None)
        msg = redact_secrets(
            f"[argus-log-fallback] op={op} path={path} identity={identity} os_error={winerror} corr={correlation_id} error={exc}"
        )
        self.last_error = msg
        try:
            print(msg, file=sys.stderr)
        except Exception:
            pass
        if platform.system() == "Windows":
            try:
                import servicemanager  # type: ignore[import-not-found]

                servicemanager.LogErrorMsg(msg)
            except Exception:
                pass

    def ensure_initialized(self, correlation_id: Optional[str] = None) -> tuple[bool, Optional[str]]:
        corr = correlation_id or self.new_correlation_id()
        with self._lock:
            try:
                if self.log_dir.is_symlink():
                    raise PermissionError(f"Refusing symlinked log directory: {self.log_dir}")
                self.log_dir.mkdir(parents=True, exist_ok=True)
                self.initialized = True
                self.last_error = None
                return True, None
            except OSError as exc:
                self.initialized = False
                self._emit_fallback_diagnostic("mkdir", self.log_dir, exc, corr)
                return False, self.last_error

    @staticmethod
    def new_correlation_id() -> str:
        return uuid.uuid4().hex[:16]

    def _should_log(self, level: LogLevel) -> bool:
        if not self.enabled:
            return False
        return _LEVEL_ORDER.get(level, 20) >= _LEVEL_ORDER.get(self.min_level, 20)

    def _rotate_if_needed(self, path: Path) -> None:
        if path.exists() and path.stat().st_size >= self.max_bytes:
            ts = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
            rotated = path.with_name(f"{path.name}.{ts}")
            path.replace(rotated)

    def prune_old_logs(self) -> int:
        if not self.log_dir.exists():
            return 0
        cutoff = datetime.now(timezone.utc) - timedelta(days=self.retention_days)
        removed = 0
        for p in self.log_dir.glob("*.log*"):
            if p.name in LOG_FILES.values():
                continue
            try:
                mtime = datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc)
                if mtime < cutoff:
                    p.unlink()
                    removed += 1
            except OSError:
                continue
        return removed

    def log(
        self,
        stream: str,
        level: LogLevel,
        component: str,
        action: str,
        message: str,
        *,
        correlation_id: Optional[str] = None,
        status: str = "ok",
        duration_ms: Optional[float] = None,
        error_code: Optional[str] = None,
        details: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        if not self._should_log(level):
            return None

        corr = correlation_id or self.new_correlation_id()
        entry: Dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "level": level,
            "component": component,
            "action": action,
            "correlationId": corr,
            "status": status,
            "message": redact_secrets(message),
        }
        if duration_ms is not None:
            entry["durationMs"] = round(duration_ms, 2)
        if error_code is not None:
            entry["errorCode"] = str(error_code)
        if details:
            safe_json = redact_secrets(json.dumps(details))
            entry["details"] = json.loads(safe_json)

        line = json.dumps(entry) + "\n"
        target_name = LOG_FILES.get(stream, "host-agent.log")

        with self._lock:
            target = self.log_dir / target_name
            try:
                if self.log_dir.is_symlink():
                    raise PermissionError(f"Refusing symlinked log directory: {self.log_dir}")
                self.log_dir.mkdir(parents=True, exist_ok=True)
                if target.is_symlink():
                    raise PermissionError(f"Refusing symlinked log file: {target}")
                self._rotate_if_needed(target)
                with target.open("a", encoding="utf-8") as f:
                    f.write(line)
                if level == "ERROR" and target_name != "errors.log":
                    err_path = self.log_dir / "errors.log"
                    if err_path.is_symlink():
                        raise PermissionError(f"Refusing symlinked log file: {err_path}")
                    self._rotate_if_needed(err_path)
                    with err_path.open("a", encoding="utf-8") as ef:
                        ef.write(line)
                self.initialized = True
            except OSError as exc:
                self._emit_fallback_diagnostic("write", target, exc, corr)
        return entry

    def export_zip(self, dest_zip: Path) -> Path:
        dest_zip.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(dest_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            if self.log_dir.exists():
                for p in sorted(self.log_dir.glob("*.log*")):
                    if p.is_file():
                        content = redact_secrets(p.read_text(encoding="utf-8", errors="replace"))
                        zf.writestr(p.name, content)
        return dest_zip

    def clear_logs(self) -> None:
        with self._lock:
            if not self.log_dir.exists():
                return
            for p in self.log_dir.glob("*.log*"):
                try:
                    p.unlink()
                except OSError:
                    continue
