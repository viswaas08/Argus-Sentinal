from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import threading

from argus_agent.core.config import HttpEndpointConfig
from argus_agent.recovery.executor import execute_approved_command
from argus_agent.storage.offline_queue import OfflineQueue
from argus_runtime.agents.detection import DetectionAgent
from argus_runtime.agents.prediction import PredictionAgent
from argus_runtime.agents.recovery import RecoveryAgent
from argus_runtime.agents.verification import VerificationAgent
from argus_runtime.finops.analyzer import FinOpsAnalyzer
from argus_runtime.gemini.investigator import GeminiInvestigator
from argus_runtime.policy.priority import calculate_priority
from argus_runtime.policy.recovery_policy import can_human_approve


class _OkHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"OK")

    def log_message(self, format, *args):
        return


def test_end_to_end_safe_detection_approval_execution_verification_pipeline(tmp_path: Path):
    # Start safe local simulated HTTP service
    server = HTTPServer(("127.0.0.1", 0), _OkHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        org_id = "org-demo"
        agent_id = "ag-demo"
        ep = HttpEndpointConfig(id="demo-api", name="demo-api", url=f"http://127.0.0.1:{port}/health")

        # 1. Detection
        detector = DetectionAgent()
        before_telemetry = {
            "cpu": {"totalPercent": 15.0},
            "memory": {"percent": 30.0},
            "applications": [{"id": "demo-api", "name": "demo-api", "available": False}],
        }
        anomalies = detector.detect(org_id, agent_id, before_telemetry)
        assert len(anomalies) == 1
        incident = anomalies[0]

        # 2. Priority & Investigation
        prio = calculate_priority(4, 4, 4)
        assert prio.band == "P2"
        inv = GeminiInvestigator(api_key="").investigate(incident)
        assert inv["canOverridePriority"] is False

        # 3. Recovery proposal + Human approval gate
        plan = RecoveryAgent().propose_plan(incident, host_os="Linux")
        assert plan["requiresHumanApproval"] is True
        assert can_human_approve("staff", "u-staff").allowed is False
        assert can_human_approve("manager", "u-mgr").allowed is True

        # 4. Approved command execution on Host Agent
        queue = OfflineQueue(tmp_path / "agent.db")
        cmd = {
            "id": "cmd-e2e-1",
            "orgId": org_id,
            "agentId": agent_id,
            "action": "run_health_check",
            "target": "demo-api",
            "status": "approved",
            "approvedByUid": "u-mgr",
            "expiresAt": (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat(),
        }
        exec_res = execute_approved_command(cmd, agent_id, org_id, [], queue, http_endpoints=[ep])
        assert exec_res["status"] == "completed"
        assert exec_res["result"]["ok"] is True

        # 5. Independent Verification
        after_telemetry = {
            "cpu": {"totalPercent": 14.0},
            "memory": {"percent": 29.0},
            "applications": [{"id": "demo-api", "name": "demo-api", "available": True}],
        }
        ver = VerificationAgent().verify("demo-api", before_telemetry, after_telemetry)
        assert ver["outcome"] == "recovered"

        # 6. Prediction & FinOps
        pred = PredictionAgent().analyze_series(agent_id, "cpu", [12.0, 14.0, 15.0, 14.0])
        assert pred["riskLevel"] == "low"
        finops = FinOpsAnalyzer().analyze_host(agent_id, [14.0] * 6, [29.0] * 6, 4, 8.0)
        assert len(finops) == 1
    finally:
        server.shutdown()
        server.server_close()
