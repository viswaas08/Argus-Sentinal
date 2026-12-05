from __future__ import annotations

import logging
import platform
import signal
import threading
import time
from datetime import datetime, timezone
from typing import Callable

from argus_agent.authentication.firebase_auth import FirebaseAuthClient
from argus_agent.collectors.app_collector import check_http_endpoints
from argus_agent.collectors.db_collector import check_databases
from argus_agent.collectors.system_collector import SystemCollector
from argus_agent.communication.firestore_client import FirestoreRestClient
from argus_agent.core.config import AgentConfig, is_enrolled_config_valid, load_agent_config
from argus_agent.core.logging_system import StructuredLogger, resolve_log_dir
from argus_agent.recovery.executor import execute_approved_command
from argus_agent.security.credentials import CredentialStore
from argus_agent.storage.offline_queue import OfflineQueue
from argus_agent.windows.win_services import collect_windows_services
from argus_agent.linux.linux_services import collect_systemd_services

logger = logging.getLogger("argus_agent")


def run_agent_loop(
    config: AgentConfig | None = None,
    stop_check: Callable[[], bool] | None = None,
) -> None:
    cfg = config or load_agent_config()
    slog = StructuredLogger(resolve_log_dir(cfg.data_dir))
    slog.ensure_initialized()
    slog.log("host-agent", "INFO", "host-agent", "service_startup", f"Starting Host Agent loop (data_dir={cfg.data_dir}, log_dir={slog.log_dir})")
    cred_store = CredentialStore(cfg.data_dir / "credentials.json")
    queue = OfflineQueue(cfg.data_dir / "telemetry.db", max_rows=cfg.offline_queue_max_rows)
    collector = SystemCollector()
    reload_event = threading.Event()

    def _refresh_runtime() -> tuple[AgentConfig, dict | None, FirebaseAuthClient | None, FirestoreRestClient | None]:
        latest_cfg = cfg if config is not None and (cfg.data_dir / "agent.json").exists() is False else load_agent_config(cfg.data_dir)
        latest_creds = cred_store.load()
        if latest_creds:
            latest_cfg.agent_id = latest_cfg.agent_id or latest_creds.get("agentId", "")
            latest_cfg.org_id = latest_cfg.org_id or latest_creds.get("orgId", "")
        ready = is_enrolled_config_valid(latest_cfg, latest_creds)
        ac = FirebaseAuthClient(latest_cfg.firebase_api_key) if latest_cfg.firebase_api_key else None
        fc = (
            FirestoreRestClient(latest_cfg.firebase_project_id, latest_creds.get("idToken", "") if latest_creds else "")
            if ready
            else None
        )
        return latest_cfg, latest_creds, ac, fc

    cfg, creds, auth_client, fs_client = _refresh_runtime()
    if not fs_client:
        logger.info("Agent is running in un-enrolled standby mode (awaiting Connection Center enrollment).")

    ipc_mgr = None
    try:
        from argus_agent.ipc.server import start_ipc_server_thread

        ipc_mgr = start_ipc_server_thread(cfg, lambda: bool(stop_check and stop_check()), reload_event=reload_event)
        ipc_mgr.wait_ready(timeout=5.0)
    except Exception as exc:
        logger.warning("Local IPC server could not start: %s", exc)

    last_cpu = 0.0
    last_disk = 0.0
    last_hb = 0.0
    last_cmd = 0.0

    while not (stop_check and stop_check()):
        if reload_event.is_set():
            reload_event.clear()
            cfg, creds, auth_client, fs_client = _refresh_runtime()
            slog.log(
                "host-agent",
                "INFO",
                "host-agent",
                "config_reload",
                f"Reloaded agent configuration and credentials (enrolled={bool(fs_client)})",
            )
        now = time.monotonic()
        ts_iso = datetime.now(timezone.utc).isoformat()

        if now - last_cpu >= cfg.cpu_mem_interval_s:
            metric = {
                "agentId": cfg.agent_id,
                "orgId": cfg.org_id,
                "timestamp": ts_iso,
                **collector.collect_cpu_memory(),
                "network": collector.collect_network(),
            }
            queue.enqueue("metrics", metric, collected_at=ts_iso)
            last_cpu = now

        if now - last_disk >= cfg.disk_interval_s:
            sys_name = platform.system()
            if sys_name == "Windows":
                services = collect_windows_services(cfg.allowed_services or None)
            elif sys_name == "Linux":
                services = collect_systemd_services(cfg.allowed_services or None)
            else:
                services = []
            snapshot = {
                "agentId": cfg.agent_id,
                "orgId": cfg.org_id,
                "timestamp": ts_iso,
                "disks": collector.collect_disk(),
                "processes": collector.collect_processes(),
                "services": services,
                "applications": check_http_endpoints(cfg.http_endpoints),
                "databases": check_databases(cfg.database_monitors),
            }
            queue.enqueue("metrics", snapshot, collected_at=ts_iso)
            last_disk = now

        # Attempt online sync
        if fs_client and cfg.org_id and cfg.agent_id:
            try:
                if now - last_hb >= cfg.heartbeat_interval_s:
                    fs_client.send_heartbeat(cfg.org_id, cfg.agent_id, collector.collect_os_info())
                    last_hb = now

                batch = queue.peek_batch(limit=25)
                uploaded_ids: list[str] = []
                for rec in batch:
                    fs_client.upload_metric(cfg.org_id, rec.record_id, rec.payload)
                    uploaded_ids.append(rec.record_id)
                queue.delete_batch(uploaded_ids)

                if now - last_cmd >= cfg.command_poll_interval_s:
                    for cmd in fs_client.poll_approved_commands(cfg.org_id, cfg.agent_id):
                        cmd_id = cmd.get("id")
                        if cmd_id:
                            fs_client.set_document(
                                f"organizations/{cfg.org_id}/remote_commands/{cmd_id}",
                                {"status": "executing", "claimedAt": datetime.now(timezone.utc).isoformat()},
                                update_mask=["status", "claimedAt"],
                            )
                        outcome = execute_approved_command(
                            cmd,
                            cfg.agent_id,
                            cfg.org_id,
                            cfg.allowed_services,
                            queue,
                            cfg.http_endpoints,
                        )
                        done_ts = datetime.now(timezone.utc).isoformat()
                        if cmd_id:
                            fs_client.set_document(
                                f"organizations/{cfg.org_id}/remote_commands/{cmd_id}",
                                {
                                    "status": outcome["status"],
                                    "executionResult": outcome,
                                    "completedAt": done_ts,
                                },
                                update_mask=["status", "executionResult", "completedAt"],
                            )
                        # Immediately collect and upload fresh post-execution telemetry for VerificationAgent
                        sys_name = platform.system()
                        fresh_services = (
                            collect_windows_services(cfg.allowed_services or None)
                            if sys_name == "Windows"
                            else collect_systemd_services(cfg.allowed_services or None)
                            if sys_name == "Linux"
                            else []
                        )
                        fresh_metric = {
                            "agentId": cfg.agent_id,
                            "orgId": cfg.org_id,
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                            "afterCommandId": cmd_id or "",
                            **collector.collect_cpu_memory(),
                            "services": fresh_services,
                            "applications": check_http_endpoints(cfg.http_endpoints),
                            "databases": check_databases(cfg.database_monitors),
                        }
                        fs_client.upload_metric(cfg.org_id, f"postcmd_{cmd_id or int(time.time())}", fresh_metric)
                    last_cmd = now
            except Exception as exc:
                logger.warning("Sync deferred (offline or auth refresh needed): %s", exc)
                if auth_client and creds and creds.get("refreshToken"):
                    try:
                        refreshed = auth_client.refresh_id_token(creds["refreshToken"])
                        creds["idToken"] = refreshed["idToken"]
                        creds["refreshToken"] = refreshed["refreshToken"]
                        cred_store.save(creds)
                        fs_client.id_token = refreshed["idToken"]
                    except Exception:
                        pass

        time.sleep(1.0)

    if ipc_mgr is not None:
        ipc_mgr.join(timeout=5.0)


def main() -> None:
    stop = False

    def _handle_sig(_sig: int, _frame: object) -> None:
        nonlocal stop
        stop = True

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)
    run_agent_loop(stop_check=lambda: stop)
