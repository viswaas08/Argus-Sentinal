from datetime import datetime, timedelta, timezone
from pathlib import Path
import platform

import pytest

from argus_agent.collectors.system_collector import SystemCollector
from argus_agent.collectors.db_collector import check_databases
from argus_agent.core.config import DatabaseMonitorConfig
from argus_agent.security.allowlist import validate_remote_command
from argus_agent.security.credentials import CredentialStore
from argus_agent.storage.offline_queue import OfflineQueue
from argus_agent.windows.win_services import collect_windows_services


def test_system_collector_metrics_and_no_cmdline():
    collector = SystemCollector()
    cm = collector.collect_cpu_memory()
    assert cm["cpu"]["logicalCores"] >= 1
    assert 0 <= cm["memory"]["percent"] <= 100

    disks = collector.collect_disk()
    assert isinstance(disks, list)

    net = collector.collect_network()
    assert "interfaces" in net

    procs = collector.collect_processes(max_items=5)
    assert len(procs) <= 5
    for p in procs:
        assert "cmdline" not in p


def test_offline_queue_bounded_and_preserves_timestamps(tmp_path: Path):
    q = OfflineQueue(tmp_path / "queue.db", max_rows=3)
    for i in range(5):
        q.enqueue("metrics", {"agentId": "ag-1", "seq": i}, collected_at=f"2026-12-05T12:00:0{i}Z")

    assert q.count() == 3
    batch = q.peek_batch(limit=10)
    assert [b.payload["seq"] for b in batch] == [2, 3, 4]
    q.delete_batch([batch[0].record_id])
    assert q.count() == 2


def test_dpapi_credential_roundtrip(tmp_path: Path):
    store = CredentialStore(tmp_path / "creds.json")
    secret = {"agentId": "ag-1", "orgId": "org-1", "refreshToken": "rt-secret"}
    store.save(secret)
    loaded = store.load()
    assert loaded == secret


def test_command_allowlist_and_safety_checks():
    future = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
    past = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()

    base_cmd = {
        "id": "cmd-1",
        "orgId": "org-1",
        "agentId": "ag-1",
        "status": "approved",
        "approvedByUid": "admin-1",
        "expiresAt": future,
        "action": "restart_windows_service",
        "target": "Spooler",
    }

    assert validate_remote_command(base_cmd, "ag-1", "org-1", ["Spooler"]).valid is True
    assert validate_remote_command({**base_cmd, "status": "pending_approval"}, "ag-1", "org-1", ["Spooler"]).valid is False
    assert validate_remote_command({**base_cmd, "expiresAt": past}, "ag-1", "org-1", ["Spooler"]).valid is False
    assert validate_remote_command(base_cmd, "ag-other", "org-1", ["Spooler"]).valid is False
    assert validate_remote_command(base_cmd, "ag-1", "org-1", ["Spooler"], already_executed=True).valid is False
    assert validate_remote_command({**base_cmd, "action": "powershell_exec"}, "ag-1", "org-1", ["Spooler"]).valid is False
    assert validate_remote_command({**base_cmd, "target": "UnregisteredSvc"}, "ag-1", "org-1", ["Spooler"]).valid is False


def test_windows_services_collector_runs():
    if platform.system() == "Windows":
        svcs = collect_windows_services()
        assert len(svcs) > 0
        assert "name" in svcs[0] and "state" in svcs[0]


def test_db_collector_handles_unreachable_port():
    res = check_databases([DatabaseMonitorConfig(id="db1", name="pg", engine="postgres", host="127.0.0.1", port=59999, timeout_seconds=0.2)])
    assert len(res) == 1
    assert res[0]["available"] is False
