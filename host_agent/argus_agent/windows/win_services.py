from __future__ import annotations

import platform
import subprocess
from typing import Any, Dict, List, Optional
import psutil


def collect_windows_services(filter_names: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    if platform.system() != "Windows":
        return []
    services: List[Dict[str, Any]] = []
    allowed = set(filter_names) if filter_names else None
    for svc in psutil.win_service_iter():
        try:
            info = svc.as_dict()
            name = info.get("name", "")
            if allowed and name not in allowed:
                continue
            services.append(
                {
                    "name": name,
                    "displayName": info.get("display_name", name),
                    "state": info.get("status", "unknown"),
                    "startupType": info.get("start_type", "unknown"),
                    "pid": info.get("pid"),
                }
            )
        except Exception:
            continue
    return services


def execute_windows_service_action(action: str, service_name: str) -> Dict[str, Any]:
    """Executes only allowlisted Windows service start/restart actions without shell=True."""
    if platform.system() != "Windows":
        return {"ok": False, "error": "Not running on Windows"}

    if action == "start_windows_service":
        proc = subprocess.run(
            ["sc.exe", "start", service_name],
            capture_output=True,
            text=True,
            timeout=30,
            shell=False,
        )
        return {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "stdout": proc.stdout.strip(),
            "stderr": proc.stderr.strip(),
        }

    if action == "restart_windows_service":
        stop_proc = subprocess.run(
            ["sc.exe", "stop", service_name],
            capture_output=True,
            text=True,
            timeout=30,
            shell=False,
        )
        start_proc = subprocess.run(
            ["sc.exe", "start", service_name],
            capture_output=True,
            text=True,
            timeout=30,
            shell=False,
        )
        return {
            "ok": start_proc.returncode == 0,
            "stopReturnCode": stop_proc.returncode,
            "startReturnCode": start_proc.returncode,
            "stdout": start_proc.stdout.strip(),
            "stderr": start_proc.stderr.strip(),
        }

    return {"ok": False, "error": f"Unsupported Windows action: {action}"}
