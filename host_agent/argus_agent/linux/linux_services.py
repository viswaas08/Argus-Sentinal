from __future__ import annotations

import platform
import subprocess
from typing import Any, Dict, List, Optional


def parse_systemctl_list_units(stdout: str, filter_names: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    allowed = set(filter_names) if filter_names else None
    services: List[Dict[str, Any]] = []
    for line in stdout.splitlines():
        parts = line.strip().split(None, 4)
        if len(parts) < 4:
            continue
        unit, load_state, active_state, sub_state = parts[:4]
        description = parts[4] if len(parts) > 4 else ""
        if allowed and unit not in allowed and unit.removesuffix(".service") not in allowed:
            continue
        services.append(
            {
                "name": unit,
                "displayName": description or unit,
                "loadState": load_state,
                "state": active_state,
                "subState": sub_state,
            }
        )
    return services


def collect_systemd_services(filter_names: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    if platform.system() != "Linux":
        return []
    try:
        proc = subprocess.run(
            ["systemctl", "list-units", "--type=service", "--all", "--no-pager", "--no-legend"],
            capture_output=True,
            text=True,
            timeout=15,
            shell=False,
        )
        if proc.returncode != 0:
            return []
        return parse_systemctl_list_units(proc.stdout, filter_names)
    except OSError:
        return []


def execute_systemd_service_action(action: str, service_name: str) -> Dict[str, Any]:
    """Executes only allowlisted systemd service start/restart via scoped sudoers without shell=True."""
    if platform.system() != "Linux":
        return {"ok": False, "error": "Not running on Linux"}

    verb = "start" if action == "start_systemd_service" else "restart" if action == "restart_systemd_service" else None
    if not verb:
        return {"ok": False, "error": f"Unsupported Linux action: {action}"}

    proc = subprocess.run(
        ["sudo", "-n", "systemctl", verb, service_name],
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
