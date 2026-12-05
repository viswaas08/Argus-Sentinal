from __future__ import annotations

import platform
import subprocess
from pathlib import Path
from typing import Dict


def get_service_status() -> Dict[str, object]:
    sys_name = platform.system()
    if sys_name == "Windows":
        try:
            proc = subprocess.run(
                ["sc.exe", "query", "ArgusHostAgent"],
                capture_output=True,
                text=True,
                timeout=10,
                shell=False,
            )
            installed = proc.returncode == 0
            running = installed and "RUNNING" in proc.stdout
            return {
                "os": "windows",
                "installed": installed,
                "running": running,
                "serviceName": "ArgusHostAgent",
                "ipcEndpoint": r"\\.\pipe\argus-sentinel-agent",
            }
        except OSError as exc:
            return {"os": "windows", "installed": False, "running": False, "error": str(exc)}

    if sys_name == "Linux":
        unit_exists = Path("/etc/systemd/system/argus-agent.service").exists()
        try:
            proc = subprocess.run(
                ["systemctl", "is-active", "argus-agent.service"],
                capture_output=True,
                text=True,
                timeout=10,
                shell=False,
            )
            running = proc.returncode == 0
        except OSError:
            running = False
        return {
            "os": "linux",
            "installed": unit_exists or running,
            "running": running,
            "serviceName": "argus-agent.service",
            "ipcEndpoint": "/run/argus-agent/argus.sock",
        }

    return {"os": sys_name.lower(), "installed": False, "running": False}
