from __future__ import annotations

import platform
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import psutil

from argus_agent import __version__


class SystemCollector:
    """Collects CPU, memory, disk, network delta, process inventory, and OS metadata."""

    def __init__(self) -> None:
        self._last_net = psutil.net_io_counters(pernic=True)
        self._last_net_ts = time.monotonic()

    def collect_cpu_memory(self) -> Dict[str, Any]:
        vm = psutil.virtual_memory()
        return {
            "cpu": {
                "totalPercent": psutil.cpu_percent(interval=None),
                "perCorePercent": psutil.cpu_percent(interval=None, percpu=True),
                "logicalCores": psutil.cpu_count(logical=True) or 1,
            },
            "memory": {
                "totalBytes": vm.total,
                "usedBytes": vm.used,
                "availableBytes": vm.available,
                "percent": vm.percent,
            },
        }

    def collect_disk(self) -> List[Dict[str, Any]]:
        partitions: List[Dict[str, Any]] = []
        for part in psutil.disk_partitions(all=False):
            try:
                usage = psutil.disk_usage(part.mountpoint)
                partitions.append(
                    {
                        "device": part.device,
                        "mountpoint": part.mountpoint,
                        "fstype": part.fstype,
                        "totalBytes": usage.total,
                        "usedBytes": usage.used,
                        "freeBytes": usage.free,
                        "percent": usage.percent,
                    }
                )
            except (PermissionError, OSError):
                continue
        return partitions

    def collect_network(self) -> Dict[str, Any]:
        now_ts = time.monotonic()
        elapsed = max(now_ts - self._last_net_ts, 0.001)
        current = psutil.net_io_counters(pernic=True)
        interfaces: List[Dict[str, Any]] = []

        for iface, counters in current.items():
            prev = self._last_net.get(iface)
            tx_bps = ((counters.bytes_sent - prev.bytes_sent) / elapsed) if prev else 0.0
            rx_bps = ((counters.bytes_recv - prev.bytes_recv) / elapsed) if prev else 0.0
            interfaces.append(
                {
                    "interface": iface,
                    "bytesSent": counters.bytes_sent,
                    "bytesRecv": counters.bytes_recv,
                    "packetsSent": counters.packets_sent,
                    "packetsRecv": counters.packets_recv,
                    "txBytesPerSec": round(max(tx_bps, 0.0), 2),
                    "rxBytesPerSec": round(max(rx_bps, 0.0), 2),
                }
            )

        self._last_net = current
        self._last_net_ts = now_ts
        return {"interfaces": interfaces}

    def collect_processes(self, max_items: int = 50) -> List[Dict[str, Any]]:
        """Collects PID, name, CPU, memory, and status. Never collects command-line arguments."""
        procs: List[Dict[str, Any]] = []
        for proc in psutil.process_iter(["pid", "name", "cpu_percent", "memory_percent", "status"]):
            try:
                info = proc.info
                procs.append(
                    {
                        "pid": info["pid"],
                        "name": info["name"] or "unknown",
                        "cpuPercent": round(info.get("cpu_percent") or 0.0, 2),
                        "memoryPercent": round(info.get("memory_percent") or 0.0, 2),
                        "status": info.get("status") or "unknown",
                    }
                )
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                continue
        procs.sort(key=lambda p: (p["cpuPercent"], p["memoryPercent"]), reverse=True)
        return procs[:max_items]

    def collect_os_info(self) -> Dict[str, Any]:
        boot_ts = psutil.boot_time()
        return {
            "hostname": platform.node(),
            "os": platform.system(),
            "osVersion": platform.version(),
            "release": platform.release(),
            "architecture": platform.machine(),
            "bootTime": datetime.fromtimestamp(boot_ts, tz=timezone.utc).isoformat(),
            "uptimeSeconds": int(max(time.time() - boot_ts, 0)),
            "agentVersion": __version__,
        }
