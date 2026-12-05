from __future__ import annotations

import argparse
import json
import platform
import sys

from argus_agent import __version__
from argus_agent.core.config import load_agent_config, save_agent_config
from argus_agent.core.lifecycle import main as run_main_loop
from argus_agent.core.service_manager import get_service_status


def cli_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="argus-agent", description="Argus Sentinel Host Agent")
    parser.add_argument("--version", action="store_true", help="Print agent version and exit")
    parser.add_argument("--health", action="store_true", help="Print JSON health status and exit")
    parser.add_argument(
        "--enroll-stdin", action="store_true", help="Read enrollment JSON payload from stdin"
    )
    parser.add_argument("--enroll", type=str, default="", help="Single-use enrollment token")
    parser.add_argument("--org-id", type=str, default="", help="Organization ID for enrollment")
    parser.add_argument("--enrollment-id", type=str, default="", help="Enrollment ID")
    parser.add_argument("--project-id", type=str, default="", help="Firebase project ID")
    parser.add_argument("--api-key", type=str, default="", help="Firebase Web API key")
    parser.add_argument("--profile", type=str, default="standard", help="Monitoring profile")
    parser.add_argument("--service-run", action="store_true", help="Run as OS background service")
    args = parser.parse_args(argv)

    if args.version:
        print(f"argus-agent {__version__}")
        return 0

    if args.health:
        cfg = load_agent_config()
        status = get_service_status()
        status["version"] = __version__
        status["platform"] = platform.system().lower()
        status["enrolled"] = bool(cfg.agent_id and cfg.org_id and cfg.firebase_project_id)
        status["dataDir"] = str(cfg.data_dir)
        print(json.dumps(status))
        return 0

    if args.enroll_stdin or args.enroll:
        from argus_agent.authentication.enrollment import claim_enrollment
        from argus_agent.security.credentials import CredentialStore

        if args.enroll_stdin:
            payload = json.loads(sys.stdin.read())
            token = str(payload.get("token", ""))
            org_id = str(payload.get("orgId", ""))
            enrollment_id = str(payload.get("enrollmentId", ""))
            project_id = str(payload.get("projectId", ""))
            api_key = str(payload.get("apiKey", ""))
            profile = str(payload.get("profile", args.profile))
        else:
            token = args.enroll
            org_id = args.org_id
            enrollment_id = args.enrollment_id
            project_id = args.project_id
            api_key = args.api_key
            profile = args.profile

        cfg = load_agent_config()
        cfg.monitoring_profile = profile
        store = CredentialStore(cfg.data_dir / "credentials.json")
        if not (token and project_id and api_key and org_id and enrollment_id):
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": "Missing required enrollment fields (token, projectId, apiKey, orgId, enrollmentId)",
                    }
                ),
                file=sys.stderr,
            )
            return 2
        creds = claim_enrollment(
            project_id=project_id,
            api_key=api_key,
            org_id=org_id,
            enrollment_id=enrollment_id,
            raw_token=token,
            cred_store=store,
        )
        cfg.agent_id = creds["agentId"]
        cfg.org_id = creds["orgId"]
        cfg.firebase_project_id = project_id
        cfg.firebase_api_key = api_key
        save_agent_config(cfg)
        print(json.dumps({"ok": True, "agentId": creds["agentId"], "orgId": creds["orgId"]}))
        return 0

    if args.service_run and platform.system() == "Windows":
        from argus_agent.core.logging_system import StructuredLogger

        slog = StructuredLogger()
        try:
            import servicemanager
            from argus_agent.windows.win_service_host import ArgusWindowsService, HAS_PYWIN32

            if HAS_PYWIN32:
                slog.log("host-agent", "INFO", "windows-service", "scm_dispatch", "Connecting to Windows SCM")
                servicemanager.Initialize()
                servicemanager.PrepareToHostSingle(ArgusWindowsService)
                servicemanager.StartServiceCtrlDispatcher()
                return 0
            slog.log(
                "host-agent",
                "ERROR",
                "windows-service",
                "scm_dispatch",
                "pywin32 is unavailable; cannot run Windows Service Control Manager dispatcher",
                status="failed",
                error_code="PYWIN32_MISSING",
            )
            print("Error: pywin32 is required for --service-run on Windows.", file=sys.stderr)
            return 1
        except Exception as exc:
            err_str = str(exc)
            # 1063 = ERROR_FAILED_SERVICE_CONTROLLER_CONNECT (invoked from interactive console, not SCM)
            if "1063" not in err_str:
                slog.log(
                    "host-agent",
                    "ERROR",
                    "windows-service",
                    "scm_dispatch",
                    f"Windows SCM dispatch failed: {err_str}",
                    status="failed",
                )
                return 1
            slog.log("host-agent", "INFO", "windows-service", "scm_fallback", "Running in console mode (non-SCM)")

    run_main_loop()
    return 0


if __name__ == "__main__":
    raise SystemExit(cli_main())
