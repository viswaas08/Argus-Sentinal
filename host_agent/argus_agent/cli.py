from __future__ import annotations

import argparse
import json
import platform
import sys

from argus_agent import __version__
from argus_agent.core.config import AgentConfig
from argus_agent.core.lifecycle import main as run_main_loop
from argus_agent.core.service_manager import get_service_status


def cli_main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="argus-agent", description="Argus Sentinel Host Agent")
    parser.add_argument("--version", action="store_true", help="Print agent version and exit")
    parser.add_argument("--health", action="store_true", help="Print JSON health status and exit")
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
        status = get_service_status()
        status["version"] = __version__
        status["platform"] = platform.system().lower()
        print(json.dumps(status))
        return 0

    if args.enroll:
        from argus_agent.authentication.enrollment import claim_enrollment
        from argus_agent.security.credentials import CredentialStore

        cfg = AgentConfig(monitoring_profile=args.profile)
        store = CredentialStore(cfg.data_dir / "credentials.json")
        if not (args.project_id and args.api_key and args.org_id and args.enrollment_id):
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": "Missing --project-id, --api-key, --org-id, or --enrollment-id",
                    }
                ),
                file=sys.stderr,
            )
            return 2
        creds = claim_enrollment(
            project_id=args.project_id,
            api_key=args.api_key,
            org_id=args.org_id,
            enrollment_id=args.enrollment_id,
            raw_token=args.enroll,
            cred_store=store,
        )
        print(json.dumps({"ok": True, "agentId": creds["agentId"], "orgId": creds["orgId"]}))
        return 0

    if args.service_run and platform.system() == "Windows":
        try:
            import servicemanager
            import win32serviceutil
            from argus_agent.windows.win_service_host import ArgusWindowsService, HAS_PYWIN32

            if HAS_PYWIN32 and len(sys.argv) > 1:
                servicemanager.Initialize()
                servicemanager.PrepareToHostSingle(ArgusWindowsService)
                servicemanager.StartServiceCtrlDispatcher()
                return 0
        except Exception:
            # Fall back to foreground/service loop if not invoked by Windows SCM
            pass

    run_main_loop()
    return 0


if __name__ == "__main__":
    raise SystemExit(cli_main())
